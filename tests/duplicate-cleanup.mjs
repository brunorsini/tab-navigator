import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const output = join(root, 'test-results');
const profile = await mkdtemp(join(tmpdir(), 'navigator-cleanup-'));
const pages = {
  '/field-notes': 'Field notes from the coast',
  '/reference/harbors': 'Harbors and anchorages',
  '/reference/tides': 'The coastal tide table',
  '/weather': 'Marine weather',
};
const server = createServer((req, res) => {
  const title = pages[req.url];
  res.writeHead(title ? 200 : 404, { 'Content-Type': 'text/html' });
  res.end(title ? '<!doctype html><title>' + title + '</title>' : '');
});
await new Promise((resolve, reject) =>
  server.once('error', reject).listen(0, '127.0.0.1', resolve),
);
let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    headless: true,
    channel: 'chromium',
    viewport: { width: 1240, height: 970 },
    deviceScaleFactor: 1,
    args: [
      '--no-proxy-server',
      `--host-resolver-rules=MAP library.coast.test 127.0.0.1:${server.address().port}`,
      `--disable-extensions-except=${join(root, 'extension')}`,
      `--load-extension=${join(root, 'extension')}`,
    ],
  });
  const errors = [];
  const review =
    context.pages().find((page) => page.url() === 'about:blank') || (await context.newPage());
  review.on('pageerror', (error) => errors.push(error.message));
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const home = 'http://library.coast.test';
  await review.goto(base + '/options.html');
  await review.waitForFunction(async () => {
    const tours = await chrome.tabs.query({ url: chrome.runtime.getURL('tour.html') });
    return tours.length > 0;
  });
  await review.evaluate(async () => {
    const tours = await chrome.tabs.query({ url: chrome.runtime.getURL('tour.html') });
    await chrome.tabs.remove(tours.map((tab) => tab.id));
  });
  await review.bringToFront();
  const otherWindow = await review.evaluate(async (home) => {
    const here = await chrome.tabs.getCurrent();
    for (const path of ['field-notes', 'reference/harbors', 'reference/tides']) {
      for (let copy = 0; copy < 2; copy++) {
        await chrome.tabs.create({
          windowId: here.windowId,
          url: home + '/' + path,
          active: false,
        });
      }
    }
    await chrome.tabs.create({ windowId: here.windowId, url: home + '/weather', active: false });
    const other = await chrome.windows.create({ url: home + '/weather', focused: false });
    await chrome.tabs.create({ windowId: other.id, url: home + '/field-notes', active: false });
    await chrome.windows.update(here.windowId, { focused: true });
    const saved = await chrome.runtime.sendMessage({
      type: 'settings',
      settings: { currentWindow: true },
    });
    if (!saved.ok) throw new Error(saved.error);
    return other.id;
  }, home);
  await review.waitForFunction(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs.length === 10 && tabs.every((tab) => tab.status === 'complete');
  });
  await review.goto(base + '/review.html');
  const verifyCount = async (n) => {
    await review.waitForFunction(
      (n) =>
        document.getElementById('open-tab-total')?.getAttribute('aria-label') === n + ' open tabs',
      n,
    );
    assert.equal(await review.evaluate(async () => (await chrome.tabs.query({})).length), n);
  };
  await verifyCount(10);
  await review.setViewportSize({ width: 390, height: 844 });
  const help = review.locator('#tab-resource-help');
  await review.getByRole('button', { name: 'About tab memory and CPU' }).click();
  await help.waitFor();
  assert.match(await help.innerText(), /More tools → Task manager/i);
  const helpBox = await help.boundingBox();
  assert.ok(helpBox.x >= 0 && helpBox.x + helpBox.width <= 390, 'resource help fits the viewport');
  await review.keyboard.press('Escape');
  await help.waitFor({ state: 'hidden' });
  await review.setViewportSize({ width: 1240, height: 970 });
  const cards = review.locator('.duplicate-card');
  const group = cards.filter({ has: review.getByRole('heading', { name: pages['/field-notes'] }) });
  await group.waitFor();
  assert.equal(
    await group.locator('.copy-row').count(),
    2,
    'the third copy is outside the selected window',
  );
  const verifyLoaded = (loaded, unloaded) =>
    review.waitForFunction(
      ([loaded, unloaded]) =>
        document.getElementById('tab-load-state')?.textContent.trim() ===
        loaded + ' loaded · ' + unloaded + ' unloaded',
      [loaded, unloaded],
    );
  const discardedId = Number(
    await group.locator('.copy-row[data-choice="close"]').getAttribute('data-tab'),
  );
  const unloadedId = await review.evaluate(
    async (id) => (await chrome.tabs.discard(id)).id,
    discardedId,
  );
  await verifyLoaded(9, 1);
  // Chromium can replace a tab when discarding it. Reopen cleanup as a user would
  // with an already-unloaded copy and use the IDs from that snapshot.
  await review.reload();
  await verifyCount(10);
  await verifyLoaded(9, 1);
  const unloadedRow = group.locator(`.copy-row[data-tab="${unloadedId}"]`);
  await unloadedRow.getByText('Unloaded', { exact: true }).waitFor();
  if ((await unloadedRow.getAttribute('data-choice')) === 'keep') {
    await group
      .locator('.copy-row[data-choice="close"]')
      .getByRole('button', { name: /^Keep / })
      .click();
    await unloadedRow.getByRole('button', { name: /^Mark to close / }).click();
  }
  await Promise.all([
    review.waitForFunction(
      () => document.querySelector('.tab-total-track')?.getAnimations().length,
    ),
    group.locator('.group-close').click(),
  ]);
  await verifyCount(9);
  await verifyLoaded(9, 0);
  await group.waitFor({ state: 'detached' });
  assert.equal(await review.locator('#review-tools').isVisible(), false);
  const undo = review.locator('#undo-bars .undo-latest .undo-restore');
  await undo.waitFor();
  assert.match(
    await review.locator('#review-notice').innerText(),
    /Chrome had already unloaded it/,
  );
  await review.evaluate(() => window.scrollTo(0, 0));
  await review.locator('#open-tab-total').evaluate(async (node) => {
    await Promise.allSettled(
      node.getAnimations({ subtree: true }).map((animation) => animation.finished),
    );
  });
  await mkdir(output, { recursive: true });
  await review.screenshot({ path: join(output, 'duplicate-cleanup-after-close.png') });
  await undo.click();
  await verifyCount(10);
  await review.bringToFront();
  await group.waitFor();

  // Filtering controls the close selection. Both the counter and Undo cover real browser tabs.
  await review.emulateMedia({ reducedMotion: 'reduce' });
  await review.locator('#filter').fill('reference');
  assert.equal(await cards.count(), 2);
  await verifyCount(10);
  await review.locator('#primary').click();
  await verifyCount(8);
  await cards.first().waitFor({ state: 'detached' });
  assert.match(await review.locator('#review-notice').innerText(), /2 were loaded/);
  assert.equal(await review.locator('#review-tools').isVisible(), false);
  assert.equal(
    await review
      .locator('#open-tab-total')
      .evaluate((node) => node.getAnimations({ subtree: true }).length),
    0,
  );
  assert.equal(
    await review.evaluate(
      async (url) => (await chrome.tabs.query({ url })).length,
      home + '/field-notes',
    ),
    3,
  );
  const away = await review.evaluate(
    async ({ windowId, url }) => {
      const tab = await chrome.tabs.create({ windowId, url, active: false });
      return tab.id;
    },
    { windowId: otherWindow, url: home + '/weather' },
  );
  await verifyCount(9);
  await review.evaluate((id) => chrome.tabs.remove(id), away);
  await verifyCount(8);
  await undo.click();
  await verifyCount(10);
  await review.bringToFront();
  await cards.nth(1).waitFor();
  assert.equal(await cards.count(), 2);

  await review.setViewportSize({ width: 1240, height: 1060 });
  await review.reload();
  await verifyCount(10);
  await review.locator('#filter').fill('field notes');
  await group.waitFor();
  assert.equal(await cards.count(), 1);
  const scope = review.locator('#filter-scope');
  await scope.waitFor();
  assert.match(
    await scope.innerText(),
    /Showing 1 of 3 repeated pages in this window\. Actions apply only to matches\./,
  );
  const selectedIds = await group
    .locator('.copy-row')
    .evaluateAll((rows) => rows.map((row) => Number(row.dataset.tab)));
  assert.equal(selectedIds.length, 2);
  const otherIds = await review.evaluate(
    async (selected) =>
      (await chrome.tabs.query({}))
        .map((tab) => tab.id)
        .filter((id) => !selected.includes(id))
        .sort(),
    selectedIds,
  );
  await group
    .locator('.copy-row[data-choice="keep"]')
    .getByRole('button', { name: /^Mark to close / })
    .click();
  const closeAll = group.locator('.group-close');
  assert.equal(await closeAll.innerText(), 'Close all 2 copies');
  assert.equal(await closeAll.getAttribute('data-close-all'), 'true');
  assert.equal(await group.locator('.copy-row[data-choice="close"]').count(), 2);
  const beforeUrl = review.url();
  await review.evaluate(() => window.scrollTo(0, 0));
  await review.screenshot({ path: join(output, 'duplicate-close-all.png') });
  await closeAll.click();
  await verifyCount(8);
  await group.waitFor({ state: 'detached' });
  assert.match(await scope.innerText(), /Showing 0 of 2 repeated pages/);
  assert.equal(review.url(), beforeUrl);
  assert.equal(await review.locator('#filter').inputValue(), 'field notes');
  assert.deepEqual(
    await review.evaluate(async () => (await chrome.tabs.query({})).map((tab) => tab.id).sort()),
    otherIds,
    'closing every in-scope copy preserves all other tab IDs',
  );
  await undo.click();
  await verifyCount(10);
  await review.bringToFront();
  await group.waitFor();
  assert.equal(await group.locator('.copy-row').count(), 2);
  assert.equal(
    await review.evaluate(
      async (url) => (await chrome.tabs.query({ url })).length,
      home + '/field-notes',
    ),
    3,
  );
  await review.locator('#filter').fill('');
  await scope.waitFor({ state: 'hidden' });
  assert.equal(await cards.count(), 3);
  assert.deepEqual(errors, []);
  console.log(
    'One-click group, filtered bulk and explicit close-all cleanup, scoped Undo, and cross-window counts passed.',
  );
} finally {
  await context?.close();
  server.close();
  await rm(profile, { recursive: true, force: true });
}
