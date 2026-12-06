import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { checkOrganizerActions } from './organizer-actions.mjs';
import { checkGoogleServices } from './organizer-google.mjs';
import { checkBookmarkSearch, checkBookmarkSearchDenied } from './bookmark-search.mjs';
import { checkBookmarkChooser } from './bookmark-chooser.mjs';

const root = resolve(import.meta.dirname, '..');
const output = join(root, 'test-results');
const scratch = await mkdtemp(join(tmpdir(), 'navigator-map-'));
const fixture = [
  ['atelier.test/products/field-lamp', 'Field lamp in brushed brass', 112],
  ['atelier.test/products/field-stool', 'Oak folding stool', 105],
  ['supply.test/products/wax', 'Studio finishing wax', 147],
  ['printroom.test/articles/woodcuts', 'A field guide to woodcuts', 115],
  ['vimeo.com/42', 'A morning at the letterpress', 125],
  // The same URL in a newer tab must survive the scoped action.
  ['atelier.test/products/field-lamp', 'Field lamp in brushed brass', 3],
  ['supply.test/products/paper', 'Handmade paper sampler', 51],
  ['printroom.test/articles/maps', 'Reading a coastal chart', 40],
  ['printroom.test/articles/birds', 'The birds of the salt marsh', 12],
  ['printroom.test/articles/color', 'Pigments of the coast', 2],
  ['github.com/field-studio/plates/issues/4', 'Layout notes for the autumn issue', 21],
  ['github.com/field-studio/press', 'A small printing press', 1],
  ['reddit.com/r/letterpress', 'Letterpress community', 1],
  ['vimeo.com/108', 'Working with copper plates', 225],
  ['radio.test/programs/night', 'Late-night radio', 40],
  ['supply.test/products/book', 'Pinned studio reference', 111, true],
].map(([address, title, days, pinned = false]) => ({
  url: 'https://' + address,
  title,
  days,
  pinned,
}));

function launch(profile, extension) {
  return chromium.launchPersistentContext(join(scratch, profile), {
    headless: true,
    channel: 'chromium',
    viewport: { width: 1440, height: 1000 },
    args: [
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  });
}
async function openOrganizer(context) {
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const organizer = await context.newPage();
  await organizer.goto('chrome-extension://' + new URL(worker.url()).host + '/organize.html');
  return organizer;
}
let context;
try {
  // Scope the headless browser's bookmark grant to a temporary extension copy.
  const extension = join(scratch, 'extension');
  await cp(join(root, 'extension'), extension, { recursive: true });
  const manifestPath = join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.permissions.push('bookmarks');
  manifest.optional_permissions = manifest.optional_permissions.filter(
    (name) => name !== 'bookmarks',
  );
  await writeFile(manifestPath, JSON.stringify(manifest));
  context = await launch('bookmark-profile', extension);
  await context.route('https://**/*', (route) => {
    const tab = fixture.find((item) => item.url === route.request().url());
    return route.fulfill({
      status: tab ? 200 : 404,
      contentType: 'text/html',
      body: tab ? '<!doctype html><title>' + tab.title + '</title>' : '',
    });
  });
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const origin = 'chrome-extension://' + new URL(worker.url()).host;
  const organizer = await context.newPage();
  await organizer.goto(origin + '/options.html');
  const errors = [];
  organizer.on('pageerror', (error) => errors.push(error.message));
  const seed = [];
  for (const item of fixture) {
    const [page, id] = await Promise.all([
      context.waitForEvent('page', (page) => page.url() === 'about:blank'),
      organizer.evaluate(
        async (pinned) =>
          (await chrome.tabs.create({ url: 'about:blank', active: false, pinned })).id,
        item.pinned,
      ),
    ]);
    await page.goto(item.url);
    assert.equal(await page.title(), item.title);
    seed.push({ ...item, id });
  }
  await organizer.waitForFunction(
    async (ids) => {
      const tabs = await chrome.tabs.query({});
      return ids.every((id) =>
        tabs.some((tab) => tab.id === id && tab.status === 'complete' && tab.title),
      );
    },
    seed.map((item) => item.id),
  );
  // Chrome's last-used timestamps are read-only. Age just the fixture IDs in the
  // snapshot response. Every bookmark, tab close, and Undo still calls Chromium.
  await organizer.addInitScript((items) => {
    if (location.pathname !== '/organize.html') return;
    const ages = new Map(items.map(({ id, days }) => [id, days]));
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (message, ...args) => {
      const reply = await send(message, ...args);
      if (message?.type === 'snapshot' && reply?.ok) {
        for (const tab of reply.data.tabs) {
          if (ages.has(tab.tabId)) tab.lastAccessed = Date.now() - ages.get(tab.tabId) * 86400000;
        }
      }
      return reply;
    };
  }, seed);
  await organizer.goto(origin + '/organize.html');
  await organizer.bringToFront();
  await organizer.evaluate(() => document.fonts.ready);
  const legend = organizer.locator('#map-legend');
  const bucket = (name) => legend.getByRole('button', { name });
  const mode = (name) => organizer.locator('#map-modes').getByRole('button', { name, exact: true });
  const pointInSector = async (key) => {
    const sector = organizer.locator(`#map [data-map-key="${key}"]`);
    await organizer.locator('#map').scrollIntoViewIfNeeded();
    return sector.evaluate((sector) => {
      // The center of an annular slice's bounding box can fall inside the hole.
      const box = sector.getBoundingClientRect();
      for (const u of [0.5, 0.25, 0.75, 0.1, 0.9]) {
        for (const v of [0.5, 0.25, 0.75, 0.1, 0.9]) {
          const x = box.x + box.width * u;
          const y = box.y + box.height * v;
          if (document.elementFromPoint(x, y)?.closest('[data-map-key]') === sector)
            return { x, y };
        }
      }
      throw new Error('Could not hit the chart sector ' + sector.dataset.mapKey);
    });
  };
  const preview = organizer.locator('#preview');
  await bucket(/^Shopping/).waitFor();
  assert.equal(await preview.isVisible(), false);
  assert.equal(await organizer.locator('#tree input[type="checkbox"]').count(), 0);
  await mkdir(output, { recursive: true });
  await organizer.screenshot({ path: join(output, 'organizer-map-overview.png') });
  const shopping = await pointInSector('topic:shopping');
  await organizer.mouse.move(shopping.x, shopping.y);
  await organizer
    .locator('#map-peek')
    .getByText(/Shopping/)
    .first()
    .waitFor();
  await mode('Age').click();
  const age = await pointInSector('age:3-6-months');
  await organizer.mouse.click(age.x, age.y);
  await bucket(/^Shopping/).waitFor();
  const oldShopping = await pointInSector('topic:shopping');
  await organizer.mouse.move(oldShopping.x, oldShopping.y);
  await organizer
    .locator('#map-peek')
    .getByText(/^Shopping · 3 tabs · 1 copy elsewhere$/)
    .waitFor();
  await organizer.screenshot({ path: join(output, 'organizer-map-scoped.png'), fullPage: true });
  await organizer.setViewportSize({ width: 390, height: 844 });
  await organizer.locator('#archive').scrollIntoViewIfNeeded();
  assert.ok(
    await organizer.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'scoped actions fit a narrow screen',
  );
  await organizer.setViewportSize({ width: 1440, height: 1000 });
  await mode('Site').click();
  await bucket(/^atelier\.test/).click();
  await preview.waitFor();
  const rows = organizer.locator('#tree .page');
  const checks = rows.getByRole('checkbox');
  assert.equal(await checks.count(), 2, 'only the older tabs from this domain are actionable');
  assert.match(await organizer.locator('#tree').innerText(), /Oak folding stool/);
  assert.match(await organizer.locator('#tree').innerText(), /Field lamp in brushed brass/);

  const targets = seed.filter((tab) => new URL(tab.url).host === 'atelier.test' && tab.days >= 90);
  const targetIds = targets.map((tab) => tab.id);
  const allIds = () =>
    organizer.evaluate(async () => (await chrome.tabs.query({})).map((tab) => tab.id).sort());
  const outsideIds = (await allIds()).filter((id) => !targetIds.includes(id));
  const beforeBookmark = await allIds();
  await checks.first().uncheck();
  await organizer.locator('#save').click();
  assert.equal(await organizer.locator('#destination-folder').inputValue(), 'library');
  await organizer.locator('#destination-confirm').click();
  await organizer.locator('#status').filter({ hasText: '1 new bookmark saved.' }).waitFor();
  assert.deepEqual(await allIds(), beforeBookmark, 'bookmark-only leaves the whole session open');
  for (const checkbox of await checks.all()) await checkbox.check();
  await organizer.locator('#archive').click();
  await organizer.locator('#destination-confirm').click();
  const undo = organizer.locator('#organizer-undo').getByRole('button', { name: /restore/i });
  await undo.waitFor();
  assert.deepEqual(await allIds(), outsideIds, 'unrelated tabs and the newer same-URL tab survive');
  for (const tab of targets) {
    assert.equal(
      await organizer.evaluate(
        async (url) => (await chrome.bookmarks.search({ url })).length,
        tab.url,
      ),
      1,
    );
  }
  await undo.click();
  await organizer.locator('#status').filter({ hasText: '2 tabs restored.' }).waitFor();
  await expect.poll(async () => (await allIds()).length).toBe(outsideIds.length + targets.length);
  const after = await allIds();
  assert.ok(outsideIds.every((id) => after.includes(id)));
  for (const { url } of targets) {
    await expect
      .poll(() =>
        organizer.evaluate(
          async (address) => (await chrome.tabs.query({ url: address })).length,
          url,
        ),
      )
      .toBe(seed.filter((tab) => tab.url === url).length);
  }
  await checkOrganizerActions(organizer, output);
  await checkBookmarkSearch(context, worker, output);
  await checkBookmarkChooser(context, worker, output);
  assert.deepEqual(errors, []);

  // Exercise Close without prior bookmark access, using the production manifest.
  await context.close();
  context = await launch('close-profile', join(root, 'extension'));
  const reading = await context.newPage();
  const url = 'https://printroom.test/articles/woodcuts';
  await reading.route(url, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Woodcuts</title>' }),
  );
  await reading.goto(url);
  const unprivileged = await openOrganizer(context);
  await unprivileged.bringToFront();
  const hasBookmarkAccess = () =>
    unprivileged.evaluate(() => chrome.permissions.contains({ permissions: ['bookmarks'] }));
  assert.equal(await hasBookmarkAccess(), false);
  await checkBookmarkSearchDenied(
    context,
    'chrome-extension://' + new URL(unprivileged.url()).host,
  );
  await unprivileged
    .locator('#map-legend')
    .getByRole('button', { name: /^Reading/ })
    .click();
  await unprivileged.locator('#close-only').click();
  const restoreOne = unprivileged
    .locator('#organizer-undo')
    .getByRole('button', { name: /restore/i });
  await restoreOne.waitFor();
  assert.equal(
    await unprivileged.evaluate(async (url) => (await chrome.tabs.query({ url })).length, url),
    0,
  );
  assert.equal(await hasBookmarkAccess(), false);
  await restoreOne.click();
  await unprivileged.locator('#status').filter({ hasText: '1 tab restored.' }).waitFor();
  await unprivileged.waitForFunction(
    async (url) => (await chrome.tabs.query({ url })).length === 1,
    url,
  );
  await checkGoogleServices(context, unprivileged, output);
  console.log(
    'Organizer map, scoped bookmarks and archives, and close-only with Undo without bookmark permission passed.',
  );
} finally {
  await context?.close();
  await rm(scratch, { recursive: true, force: true });
}
