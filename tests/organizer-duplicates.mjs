import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';

const root = resolve(import.meta.dirname, '..');
const output = join(root, 'test-results');
const profile = await mkdtemp(join(tmpdir(), 'navigator-organize-duplicates-'));
const album = 'https://www.youtube.com/watch?v=coastal-sessions';
const concert = 'https://www.youtube.com/watch?v=live-at-the-observatory';
const variant = album + '&list=field-recordings';
const albumTitle = 'Coastal Sessions · Full album';
const concertTitle = 'Live at the Observatory · Evening concert';
const soloTitle = 'Making music with field recordings';
const seed = [
  [album, albumTitle, 127],
  [album, albumTitle, 105],
  [album, albumTitle, 4],
  [album, albumTitle, 109, true],
  [variant, albumTitle, 122],
  [concert, concertTitle, 119],
  [concert, concertTitle, 110],
  ['https://www.youtube.com/watch?v=field-notes', soloTitle, 141],
  ['https://vimeo.com/701', 'A guide to recording the sea', 12],
  ['https://studio.test/articles/rooms', 'Rooms with a view', 21],
  ['https://shop.test/products/notebook', 'Field notebook', 31],
  ['https://github.com/studio/library', 'Studio library', 40],
].map(([url, title, days, pinned = false]) => ({ url, title, days, pinned }));
let context;
try {
  const extension = join(root, 'extension');
  context = await chromium.launchPersistentContext(profile, {
    headless: true,
    channel: 'chromium',
    viewport: { width: 1280, height: 1030 },
    args: [
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  });
  const errors = [];
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const origin = 'chrome-extension://' + new URL(worker.url()).host;
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await context.route('https://**/*', (route) => {
    const item = seed.find(({ url }) => url === route.request().url());
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      status: item ? 200 : 404,
      body: item ? '<!doctype html><title>' + item.title + '</title>' : '',
    });
  });
  await page.goto(origin + '/options.html');
  for (const item of seed) {
    const [tab, id] = await Promise.all([
      context.waitForEvent('page', (tab) => tab.url() === 'about:blank'),
      page.evaluate(
        async (pinned) =>
          (await chrome.tabs.create({ url: 'about:blank', active: false, pinned })).id,
        item.pinned,
      ),
    ]);
    item.id = id;
    await tab.goto(item.url);
    assert.equal(await tab.title(), item.title);
  }
  await page.bringToFront();
  // Real Chrome tabs and actions. Only read-only last-used timestamps are seeded
  // so the test can compare two old copies with a newer, identical open address.
  await page.addInitScript((seed) => {
    const ages = new Map(seed.map(({ id, days }) => [id, days]));
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (message, ...args) => {
      const response = await send(message, ...args);
      if (message?.type === 'snapshot' && response?.ok)
        for (const tab of response.data.tabs)
          if (ages.has(tab.tabId)) tab.lastAccessed = Date.now() - ages.get(tab.tabId) * 86400000;
      return response;
    };
  }, seed);
  await page.goto(origin + '/organize.html');
  const topic = (name) => page.locator('#map-legend').getByRole('button', { name });
  const preview = page.locator('#preview');
  const backToAll = page.getByRole('button', { name: 'Back to all tabs', exact: true });
  const location = page.locator('#scope-location[aria-current="location"]');
  const quickClose = page.getByRole('button', { name: 'Close 3 duplicated tabs', exact: true });
  async function captureScope(name, first, action) {
    await page.setViewportSize({ width: 1100, height: 525 });
    await page.mouse.move(0, 0);
    await first.evaluate((element) => {
      const locationBar = document.getElementById('map-breadcrumb');
      window.scrollBy(0, element.getBoundingClientRect().top - locationBar.offsetHeight - 10);
    });
    const nav = await page.locator('#map-breadcrumb').boundingBox();
    const box = await action.boundingBox();
    assert.ok(Math.abs(nav.y) <= 1, 'scope navigation stays at the top while reading the list');
    assert.ok(
      box.y >= nav.height && box.y + box.height <= 525,
      'the action fits below the sticky scope',
    );
    await page.screenshot({ path: join(output, name) });
  }
  const allTabs = () =>
    page.evaluate(async () =>
      (await chrome.tabs.query({})).map((tab) => tab.id).sort((a, b) => a - b),
    );
  const organizerId = await page.evaluate(async () => (await chrome.tabs.getCurrent()).id);
  const activeTab = () =>
    worker.evaluate(
      async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id,
    );
  await topic(/^Watch/).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: join(output, 'organize-duplicates-overview.png') });
  await topic(/^Watch/).click();
  // Three copies of the album and two of the concert in Watch. A pinned copy
  // of the album lives outside the map; the playlist URL with the same title is unique.
  assert.equal(await location.innerText(), 'Watch');
  assert.equal(await preview.locator('#count').innerText(), '8 tabs · 5 distinct addresses');
  assert.ok(await backToAll.isVisible());
  assert.ok(await quickClose.isVisible());
  assert.equal(await preview.locator('.page').count(), 5);
  assert.equal(
    await page.locator('#duplicate-summary').innerText(),
    '3 duplicated tabs across 2 repeated pages',
  );
  assert.equal(await preview.locator('.page[data-duplicate] .copy-badge').count(), 2);
  await preview.scrollIntoViewIfNeeded();
  await preview.screenshot({ path: join(output, 'organize-watch-duplicates.png') });
  await captureScope('watch-quick-close.png', preview, quickClose);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'highlighted rows fit the narrow map',
  );
  for (const control of [backToAll, quickClose]) {
    const box = await control.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390, 'scope actions fit the narrow screen');
  }
  await page.setViewportSize({ width: 1280, height: 1030 });
  // Every ancestor is reachable. One click goes straight to the overview,
  // and browser Back restores the exact nested selection and its grouping.
  await topic(/^youtube\.com/).click();
  assert.equal(await location.innerText(), 'youtube.com');
  const parentTopic = page.locator('#scope-parents').getByRole('button', { name: 'Watch' });
  await parentTopic.waitFor();
  await backToAll.click();
  assert.equal(await location.innerText(), 'All tabs');
  assert.equal(await backToAll.isVisible(), false);
  assert.equal(await preview.isVisible(), false);
  await topic(/^Watch/).waitFor();
  await page.goBack();
  await parentTopic.waitFor();
  assert.equal(await location.innerText(), 'youtube.com');
  assert.equal(await page.locator('#map-modes [aria-pressed="true"]').innerText(), 'Age');
  await parentTopic.click();
  assert.equal(await location.innerText(), 'Watch');
  const single = preview.locator('.page').filter({ hasText: soloTitle });
  await single.getByRole('checkbox').uncheck();
  const initialIds = await allTabs();
  const visit = single.getByRole('button', { name: 'Visit ' + soloTitle, exact: true });
  await visit.scrollIntoViewIfNeeded();
  const beforeVisitTop = await page.evaluate(() => scrollY);
  await visit.click();
  await expect.poll(activeTab).toBe(seed.find((tab) => tab.title === soloTitle).id);
  assert.deepEqual(await allTabs(), initialIds, 'Visit leaves the original organizer tab open');
  await page.evaluate(() => chrome.action.openPopup());
  const returnLink = await page.waitForFunction(
    () => {
      const link = chrome.extension
        .getViews({ type: 'popup' })[0]
        ?.document.querySelector('#organize-tabs');
      return link?.textContent.includes('Return to Organize') && link;
    },
    null,
    { polling: 50 },
  );
  await returnLink.evaluate((link) => link.click());
  await expect.poll(activeTab).toBe(organizerId);
  assert.deepEqual(await allTabs(), initialIds, 'return from the toolbar reuses the same tab');
  assert.equal(await location.innerText(), 'Watch');
  assert.equal(await single.getByRole('checkbox').isChecked(), false);
  assert.ok(
    Math.abs((await page.evaluate(() => scrollY)) - beforeVisitTop) <= 1,
    'return preserves the reading position',
  );
  await page.screenshot({ path: join(output, 'organizer-after-visit.png') });
  await single.getByRole('checkbox').check();
  const albumRows = preview.locator('.page').filter({ hasText: albumTitle });
  assert.equal(await albumRows.count(), 2, 'same title, different address is its own page');
  assert.equal(await albumRows.locator('.copy-badge').count(), 1);
  assert.ok(
    (await albumRows.allInnerTexts()).some((row) => row.includes('list=field-recordings')),
    'same-title pages show their distinguishing address',
  );
  assert.match(await albumRows.locator('.copy-badge').innerText(), /3 here.*1 elsewhere/s);
  assert.match(
    await page.locator('#outside-copies').innerText(),
    /1 matching tab outside this selection/i,
  );
  const albumCard = page.locator('.duplicate-card').filter({
    has: page.getByText(album, { exact: true }),
  });
  await albumRows.getByRole('button', { name: /^review duplicates/i }).click();
  await albumCard.waitFor();
  assert.equal(
    await page.locator('.duplicate-card').count(),
    1,
    'a copy badge opens just that address',
  );
  assert.equal(
    await albumCard.locator('.copy-row').count(),
    3,
    'the pinned fourth copy stays outside Watch',
  );
  const reviewRow = albumCard.locator('.copy-row').first();
  const visitedId = Number(await reviewRow.getAttribute('data-tab'));
  await reviewRow.locator('.visit-copy').click();
  await expect.poll(activeTab).toBe(visitedId);
  const toggle = await page.evaluate(() =>
    chrome.runtime.sendMessage({ type: 'command', name: 'toggle-last' }),
  );
  assert.ok(toggle.ok, toggle.error);
  await expect.poll(activeTab).toBe(organizerId);
  assert.deepEqual(await allTabs(), initialIds);
  assert.equal(await page.locator('#duplicate-view #heading').innerText(), albumTitle);
  await page.reload();
  await albumCard.waitFor();
  assert.equal(await page.locator('.duplicate-card').count(), 1);
  assert.equal(
    await albumCard.locator('.copy-row').count(),
    3,
    'reloading a focused address never widens to the pinned fourth copy',
  );
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'review fits a narrow screen',
  );
  await page.locator('#open-tab-total[aria-label*="open tabs"]').waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.equal(await page.locator('#duplicate-view #heading').innerText(), albumTitle);
  assert.equal(
    await page.locator('#duplicate-view #intro').innerText(),
    '3 copies in Watch · 1 elsewhere',
  );
  assert.equal(await page.locator('#duplicate-view #filter').isVisible(), false);
  const firstRow = await albumCard.locator('.copy-row').first().boundingBox();
  const dock = await page.locator('#duplicate-view .review-dock').boundingBox();
  assert.ok(
    firstRow.y >= 0 && firstRow.y + firstRow.height <= dock.y,
    'first copy and its actions are fully visible above the mobile footer',
  );
  await page.screenshot({ path: join(output, 'organize-duplicates-narrow.png') });
  await page.setViewportSize({ width: 1280, height: 1030 });
  await backToAll.click();
  await albumCard.locator('.copy-row').nth(3).waitFor();
  assert.equal(await location.innerText(), 'All tabs');
  assert.ok(
    await page.locator('#duplicate-view').isVisible(),
    'the overview keeps the duplicate review open',
  );
  await page.goBack();
  await page.locator('#duplicate-view #heading').filter({ hasText: albumTitle }).waitFor();
  assert.equal(await location.innerText(), 'Watch');
  assert.equal(await albumCard.locator('.copy-row').count(), 3);
  await page.locator('#view-map').click();
  await preview.waitFor();
  await backToAll.click();
  await page.locator('#map-modes').getByRole('button', { name: 'Age', exact: true }).click();
  await topic(/^3–6 months/).click();
  // Every unpinned tab in this age range happens to belong to Watch.
  const older = seed.filter((tab) => !tab.pinned && tab.days >= 90 && tab.days < 180);
  const oldAlbum = older.filter((tab) => tab.url === album);
  assert.equal(oldAlbum.length, 2);
  assert.match(
    await page.locator('#duplicate-summary').innerText(),
    /2 duplicated tabs across 2 repeated pages/i,
  );
  const soloCheck = preview.getByRole('checkbox', { name: new RegExp(soloTitle) });
  await soloCheck.uncheck();
  const backScope = await location.innerText();
  await page.locator('#review-scope-duplicates').click();
  await albumCard.waitFor();
  const rows = albumCard.locator('.copy-row');
  const targetIds = await rows.evaluateAll((nodes) =>
    nodes.map((n) => Number(n.dataset.tab)).sort((a, b) => a - b),
  );
  assert.deepEqual(
    targetIds,
    oldAlbum.map((t) => t.id).sort((a, b) => a - b),
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('#open-tab-total[aria-label*="open tabs"]').waitFor();
  await page.screenshot({ path: join(output, 'organize-duplicates-review.png') });
  const dropped = Number(
    await albumCard.locator('.copy-row[data-choice="close"]').getAttribute('data-tab'),
  );
  const remaining = (await allTabs()).filter((id) => id !== dropped);
  await albumCard.locator('.group-close').click();
  await albumCard.waitFor({ state: 'detached' });
  assert.deepEqual(
    await allTabs(),
    remaining,
    'scoped cleanup closed exactly the marked old ID; pins, recent copies and same-title variants survived',
  );
  await page.goBack();
  await preview.waitFor();
  assert.equal(await location.innerText(), backScope);
  assert.equal(await soloCheck.isChecked(), false);
  await page.goForward();
  const panel = page.locator('#duplicate-view');
  await panel.waitFor();
  await panel.locator('.undo-latest .undo-restore').click();
  await panel
    .locator('#review-notice')
    .filter({ hasText: /1 tab reopened/ })
    .waitFor();
  await page.bringToFront();
  await albumCard.waitFor();
  assert.equal(
    await albumCard.locator('.copy-row').count(),
    2,
    'restored tab rejoins the original age scope',
  );
  const restored = await allTabs();
  assert.ok(remaining.every((id) => restored.includes(id)));
  assert.equal(restored.length, remaining.length + 1);
  const [newCopy] = await Promise.all([
    context.waitForEvent('page', (tab) => tab.url() === 'about:blank'),
    page.evaluate(() => chrome.tabs.create({ url: 'about:blank', active: false })),
  ]);
  await newCopy.goto(album);
  await page.bringToFront();
  const count = (n) =>
    page.waitForFunction((n) => {
      const total = document.getElementById('open-tab-total');
      return total?.getAttribute('aria-label') === n + ' open tabs';
    }, n);
  await count(restored.length + 1);
  assert.equal(
    await albumCard.locator('.copy-row').count(),
    2,
    'a newly opened matching address cannot widen a saved scope',
  );
  await page.locator('#view-map').click();
  await preview.waitFor();
  assert.equal(await location.innerText(), backScope);
  assert.equal(await soloCheck.isChecked(), false, 'the map retains manual choices');
  await backToAll.click();
  await page.locator('#view-duplicates').click();
  await albumCard.waitFor();
  const pin = seed.find((t) => t.pinned);
  const pinnedRow = albumCard.locator(`.copy-row[data-tab="${pin.id}"]`);
  assert.equal(await pinnedRow.getAttribute('data-choice'), 'keep');
  assert.match(await pinnedRow.innerText(), /Pinned/);
  await albumCard.locator('.copy-row').nth(4).waitFor();
  assert.equal(await albumCard.locator('.copy-row').count(), 5);
  // An external close in the same window is reflected in the all-tabs workspace
  // while the page stays open.
  await newCopy.close();
  await count(restored.length);
  await page.waitForFunction(
    (url) =>
      [...document.querySelectorAll('.duplicate-card')].some(
        (card) =>
          card.querySelector('.duplicate-address')?.textContent === url &&
          card.querySelectorAll('.copy-row').length === 4,
      ),
    album,
  );
  await page.locator('#view-map').click();
  await page.locator('#map-modes').getByRole('button', { name: 'Topic', exact: true }).click();
  await topic(/^Watch/).click();
  await quickClose.waitFor();
  const getPages = () =>
    page.evaluate(async () => (await chrome.tabs.query({})).map(({ id, url }) => ({ id, url })));
  const before = await getPages();
  const extraAddresses = new Set([album, concert]);
  const untouchedIds = before
    .filter((t) => !extraAddresses.has(t.url) || t.id === pin.id)
    .map((t) => t.id);
  await quickClose.click();
  const restore = page.locator('#organizer-undo').getByRole('button', { name: 'Restore 3 tabs' });
  await restore.waitFor();
  assert.equal(await page.locator('#duplicate-view').isVisible(), false);
  assert.equal(await location.innerText(), 'Watch');
  assert.equal(await page.locator('#close-scope-duplicates').isVisible(), false);
  const after = await getPages();
  assert.equal(after.length, before.length - 3);
  assert.ok(untouchedIds.every((id) => after.some((tab) => tab.id === id)));
  for (const url of extraAddresses)
    assert.equal(after.filter((tab) => tab.url === url && tab.id !== pin.id).length, 1);
  await captureScope('watch-quick-close-undo.png', page.locator('#organizer-undo'), restore);
  assert.equal(await activeTab(), organizerId);
  await restore.click();
  await page.locator('#status').filter({ hasText: '3 tabs restored.' }).waitFor();
  assert.equal(await activeTab(), organizerId, 'Undo leaves the organizer in front');
  await quickClose.waitFor();
  assert.equal(await location.innerText(), 'Watch');
  const reopened = await getPages();
  assert.equal(reopened.length, before.length);
  assert.ok(after.every((t) => reopened.some((tab) => tab.id === t.id)));
  for (const url of extraAddresses)
    assert.equal(
      reopened.filter((tab) => tab.url === url).length,
      before.filter((tab) => tab.url === url).length,
    );
  await page.reload();
  await quickClose.waitFor();
  assert.equal(
    await location.innerText(),
    'Watch',
    'restored tabs remain in the saved Watch scope after reload',
  );
  await quickClose.click();
  await restore.waitFor();
  await backToAll.click();
  assert.equal(await location.innerText(), 'All tabs');
  await restore.click();
  await page.locator('#status').filter({ hasText: '3 tabs restored.' }).waitFor();
  assert.equal(await activeTab(), organizerId);
  await page.goBack();
  await quickClose.waitFor();
  assert.equal(
    await location.innerText(),
    'Watch',
    'Undo from the overview also repairs the earlier Watch scope',
  );
  assert.ok(await preview.isVisible());
  assert.deepEqual(errors, []);
  console.log(
    'Scoped duplicate review and one-click cleanup preserve other tabs; Undo, nested navigation, and Back to all tabs work.',
  );
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
