import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

// Only this disposable unpacked copy pregrants the native website permission.
// The Settings toggle, capture, storage, row rendering, close, and Undo are real.
const root = resolve(import.meta.dirname, '..');
const scratch = await mkdtemp(join(tmpdir(), 'navigator-previews-'));
const extension = join(scratch, 'extension');
const output = join(root, 'test-results');
await mkdir(output, { recursive: true });
await cp(join(root, 'extension'), extension, { recursive: true });
const manifestPath = join(extension, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
manifest.host_permissions = ['<all_urls>'];
await writeFile(manifestPath, JSON.stringify(manifest));

// Different fixture sites exercise both page recognition and the favicon fallback.
const sites = {
  soundings: {
    host: 'charts',
    title: 'Soundings of the North Atlantic',
    name: 'Soundings',
    color: '#2e6775',
    symbol: 'M5 24l8-6 7 4 9-10 6 2v5l-5-1-9 10-7-4-9 6z',
  },
  'field-notes': {
    host: 'journal',
    title: 'Field notes from the lighthouse',
    name: 'Field Journal',
    color: '#9b4d35',
    symbol: 'M11 8h19v24H11zm5 4v3h10v-3zm0 7v2h8v-2z',
  },
  pilot: {
    host: 'pilot',
    title: 'The coastal pilot',
    name: 'Pilot Office',
    color: '#3d6447',
    symbol: 'M6 30 26 5l-4 18zm18-6 10-8-8 14z',
  },
  tides: {
    host: 'tides',
    title: 'Tide tables',
    name: 'Tide Almanac',
    color: '#514175',
    symbol:
      'M5 15q6-7 12 0t12 0l5-4v5q-8 9-16 2-6-5-13 2zm0 9q6-7 12 0t12 0l5-4v5q-8 9-16 2-6-5-13 2z',
  },
};
const urlFor = (path) => `http://${sites[path.split('#')[0]].host}.coast.test/${path}`;
const shoreline =
  '<svg viewBox="0 0 600 215" preserveAspectRatio="xMidYMid slice"><rect width="600" height="215" fill="#b4d8d5"/><path d="M0 0H185L201 33 169 59 188 77 152 104 156 120 121 138 137 153 101 187 108 215H0Z" fill="#e6d6ad" stroke="#688c84" stroke-width="4"/><path d="M235 0q27 38-20 70t-18 59q-34 19-46 55t-19 31m195-215q30 22-29 69t-26 75q-32 13-44 43t-25 28m181-215q19 42-29 83t-29 69q-31 27-39 63" fill="none" stroke="#80aaa8" stroke-width="4"/><path d="M110 183 254 96 438 46" fill="none" stroke="#784937" stroke-width="4" stroke-dasharray="11 9"/><circle cx="254" cy="96" r="8" fill="#a85439"/></svg>';
const lighthouse =
  '<svg viewBox="0 0 430 260"><rect width="430" height="260" fill="#e9d0a3"/><path d="M0 166q95-28 157-12t135-6 138-7v119H0" fill="#719395"/><path d="m0 240 182-50 92-7 94 27 62 19v31H0Z" fill="#555d4d"/><path d="m203 186 10-115h29l12 113Z" fill="#fff8dc"/><path d="m210 114 3-28h30l2 22Z" fill="#9d4935"/><path d="m210 73 2-18h32l3 18Z" fill="#333f3f"/><path d="m204 53 23-15 25 15Z" fill="#9d4935"/></svg>';
const server = createServer((req, res) => {
  const slug = req.url.slice(1);
  const site = sites[slug];
  if (!site || req.headers.host !== site.host + '.coast.test') {
    res.writeHead(404);
    res.end();
    return;
  }
  const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="9" fill="${site.color}"/><path d="${site.symbol}" fill="#fff9e9" fill-rule="evenodd"/></svg>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>${site.title}</title>
    <link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icon)}">
    <style>*{box-sizing:border-box}body{margin:0;background:#f7f2e7;color:#243830;font:25px Georgia,serif}
    header{padding:18px 36px;border-bottom:2px solid currentColor;font-size:25px}main{padding:24px 36px}
    h1{font-size:54px;line-height:1.03;margin:10px 0 22px}figure{margin:0}svg{display:block;width:100%;height:300px}
    .journal{display:grid;grid-template-columns:1fr 1fr;align-items:center;background:#f0e5cf}
    .journal h1{font-weight:400;font-size:76px}.journal svg{height:auto}p{margin:18px 36px}</style>
    <header>${site.name}</header><main class="${slug === 'field-notes' ? 'journal' : ''}"><h1>${site.title}</h1>
    <figure>${slug === 'soundings' ? shoreline : slug === 'field-notes' ? lighthouse : ''}</figure></main>
    <p>Notes and charts from the coastal survey.</p></html>`);
});
await new Promise((resolve, reject) =>
  server.once('error', reject).listen(0, '127.0.0.1', resolve),
);
const hostSuffix = '.coast.test';
const context = await chromium.launchPersistentContext(join(scratch, 'profile'), {
  channel: 'chromium',
  headless: true,
  deviceScaleFactor: 2,
  viewport: { width: 960, height: 720 },
  args: [
    '--no-proxy-server',
    `--host-resolver-rules=MAP *.coast.test 127.0.0.1:${server.address().port}`,
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
  ],
});
try {
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  async function waitForOptionState(fn, arg) {
    for (let i = 0; i < 80; i++) {
      if (await options.evaluate(fn, arg)) return;
      await delay(150);
    }
    throw Error('Timed out waiting for ' + fn.toString());
  }
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const errors = [];
  context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
  const options = await context.newPage();
  await options.goto(`${base}/options.html`);
  const setting = options.locator('#tab-previews');
  await setting.waitFor();
  assert.equal(await setting.isChecked(), false);
  const urls = [
    'soundings',
    'soundings',
    'soundings',
    'field-notes',
    'field-notes',
    'field-notes#east',
    'pilot',
    'tides',
  ];
  const pages = [];
  for (const path of urls) {
    const page = await context.newPage();
    await page.goto(urlFor(path));
    pages.push(page);
  }
  const popup = await context.newPage();
  const search = popup.locator('#search');
  // One copy can have its own title even though all three have the same address.
  await pages[1].evaluate(() => {
    document.title += ' · Night watch log';
  });
  await popup.goto(`${base}/popup.html`);
  const copyCue = popup.locator('#results .duplicate-copy-cue');
  await copyCue
    .filter({ hasText: /^3 copies$/ })
    .first()
    .waitFor();
  assert.equal(await popup.locator('#search-duplicates').isVisible(), false);
  await search.fill('Night watch log');
  await popup.waitForFunction(
    () =>
      document.querySelectorAll('#results .result').length === 1 &&
      document.querySelector('#results .result-title')?.textContent.includes('Night watch log'),
  );
  assert.equal(await copyCue.innerText(), '3 copies', 'a lone match still shows its open copies');
  assert.equal(
    await popup.locator('#search-duplicates').isVisible(),
    false,
    'the search cannot close copies outside its results',
  );
  const organize = popup.locator('#selection-bar').getByRole('link');
  assert.equal(await organize.count(), 1);
  await organize.filter({ hasText: /Organize tabs\s*\(3 duplicated tabs\)/ }).waitFor();
  const [workspace] = await Promise.all([context.waitForEvent('page'), organize.press('Enter')]);
  await workspace.locator('#view-map[aria-pressed="true"]').waitFor();
  assert.equal(new URL(workspace.url()).pathname, '/organize.html');
  await workspace.locator('#view-duplicates').click();
  await workspace.locator('#duplicate-view .duplicate-card').first().waitFor();
  await workspace.close();
  await popup.bringToFront();
  await pages[1].evaluate((title) => {
    document.title = title;
  }, sites.soundings.title);
  await search.fill('coast');
  await popup.locator('#close-search-duplicates').waitFor();
  assert.equal(await popup.locator('.tab-thumbnail').count(), 0);
  if ((await popup.locator('#domain-filter').getAttribute('aria-pressed')) === 'true')
    await popup.locator('#domain-filter').click();
  await options.bringToFront();
  await setting.check();
  await waitForOptionState(
    async () => (await chrome.storage.local.get('settings')).settings?.tabPreviews,
  );

  // Revisit only these three pages. Identical URLs in other tabs must keep their own favicon.
  for (const page of [pages[5], pages[3], pages[0]]) {
    // A quick look at another tab interleaves captured and uncaptured results.
    if (page === pages[3]) await pages[4].bringToFront();
    if (page === pages[0]) await pages[7].bringToFront();
    await page.bringToFront();
    const url = page.url();
    await waitForOptionState(async (url) => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tab?.url !== url) return false;
      const { getTabThumbnail } = await import('./lib/tab-thumbnail-store.js');
      return Boolean(await getTabThumbnail(tab.id, url));
    }, url);
  }
  await popup.bringToFront();
  await popup.reload();
  await popup.locator('#results .result').first().waitFor();
  await search.fill('coast');
  await popup.waitForFunction(
    () => document.querySelectorAll('.tab-visual.has-thumbnail img.tab-thumbnail').length === 3,
  );
  assert.equal(await popup.locator('.tab-visual.has-thumbnail .site-icon').count(), 3);
  const geometry = await popup.evaluate(() => {
    const rect = document.getElementById('results').getBoundingClientRect();
    const rows = [...document.querySelectorAll('#results .result')].map((el) =>
      el.getBoundingClientRect(),
    );
    const tiles = [...document.querySelectorAll('#results .tab-visual')];
    const tileSizes = tiles.map((tile) => {
      const r = tile.getBoundingClientRect();
      return [r.width, r.height, getComputedStyle(tile).borderLeftWidth];
    });
    const fallbackSize = tiles
      .filter((tile) => !tile.classList.contains('has-thumbnail'))
      .map((tile) => tile.querySelector('.favicon').getBoundingClientRect().width);
    return {
      tileSizes,
      fallbackSize,
      visible: rows.filter((row) => row.top >= rect.top && row.bottom <= rect.bottom).length,
      height: rows[0].height,
      pixels: [...document.querySelectorAll('img.tab-thumbnail')].map((img) => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const draw = canvas.getContext('2d');
        draw.drawImage(img, 0, 0);
        return {
          size: [canvas.width, canvas.height],
          sample: [...draw.getImageData(42, 30, 1, 1).data],
          edges: [1, canvas.width - 2].map((x) => [...draw.getImageData(x, 30, 1, 1).data]),
        };
      }),
    };
  });
  assert(geometry.visible >= 5, `Only ${geometry.visible} full rows`);
  assert.equal(geometry.height, 62);
  assert.equal(
    new Set(geometry.tileSizes.map((size) => size.join(','))).size,
    1,
    'All tab visuals use the same footprint',
  );
  assert.equal(geometry.tileSizes[0][2], '0px');
  assert(
    geometry.fallbackSize.length > 0 && geometry.fallbackSize.every((width) => width >= 24),
    'Uncaptured tabs have legible favicons',
  );
  assert(geometry.pixels.every(({ size: [w, h] }) => w === 160 && h === 90));
  const oldMatte = [32, 34, 36];
  assert(
    geometry.pixels.every(({ edges }) =>
      edges.every((pixel) => oldMatte.some((value, i) => Math.abs(value - pixel[i]) > 8)),
    ),
    'A 4:3 page should fill the landscape capture without black sidebars',
  );
  assert(
    new Set(geometry.pixels.map((p) => p.sample.join(','))).size >= 2,
    'Different pages must capture different pixels',
  );
  const visibleCues = await popup.locator('#results').evaluate((list) => {
    const bounds = list.getBoundingClientRect();
    return [...list.querySelectorAll('.duplicate-copy-cue')]
      .filter((cue) => {
        const box = cue.closest('.result').getBoundingClientRect();
        return box.top >= bounds.top && box.bottom <= bounds.bottom;
      })
      .map((cue) => cue.dataset.keeping);
  });
  assert.deepEqual(new Set(visibleCues), new Set(['true', 'false']));
  await popup.locator('body').screenshot({ path: join(output, 'search-tab-previews.png') });
  await popup.locator('#domain-filter').click();
  await popup.locator('.domain-heading').first().waitFor();
  assert(
    await popup.locator('#results').evaluate((list) => {
      const bounds = list.getBoundingClientRect();
      return (
        [...list.querySelectorAll('.result')].filter((row) => {
          const box = row.getBoundingClientRect();
          return box.top >= bounds.top && box.bottom <= bounds.bottom;
        }).length >= 5
      );
    }),
    'A domain heading and collapsed duplicate summary should still leave five full rows',
  );
  await popup.locator('#domain-filter').click();
  const inlineGroups = popup.locator('#duplicate-pages .duplicate-page');
  assert.equal(await inlineGroups.count(), 2);
  assert.deepEqual(
    (await inlineGroups.locator('.duplicate-page-title').allTextContents()).sort(),
    [sites.soundings.title, sites['field-notes'].title].sort(),
  );
  for (const row of await inlineGroups.all()) assert(await row.isVisible());
  assert.equal(await popup.locator('#duplicate-summary').isVisible(), false);
  const duplicateRows = popup
    .locator('#results .result')
    .filter({ has: popup.locator('.duplicate-copy-cue') });
  assert.equal(await duplicateRows.count(), 5);
  const kept = popup.locator('#results .duplicate-copy-cue[data-keeping="true"]');
  const extras = popup.locator('#results .duplicate-copy-cue[data-keeping="false"]');
  assert.equal(await kept.count(), 2);
  assert.equal(await extras.count(), 3);
  assert.equal(await duplicateRows.filter({ hasText: '#east' }).count(), 0);
  assert(await inlineGroups.locator('button[data-duplicate-url]').first().isVisible());

  await options.locator('#theme').selectOption('light');
  await popup.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await popup.locator('body').screenshot({ path: join(output, 'search-tab-previews-light.png') });
  await options.locator('#theme').selectOption('dark');
  await popup.waitForFunction(() => document.documentElement.dataset.theme === 'dark');

  // Leave a real site active while rendering the action's popup document in the background.
  await pages[0].bringToFront();
  await popup.emulateMedia({ reducedMotion: 'reduce' });
  await popup.reload();
  const currentRow = popup.locator('#results [role="option"][aria-current="page"]');
  const highlighted = popup.locator('#results [role="option"][aria-selected="true"]');
  await currentRow.getByText(sites.soundings.title, { exact: true }).waitFor();
  await popup.locator('.origin-ledge').getByText('Current tab', { exact: true }).waitFor();
  await currentRow.locator('.favicon.loaded').waitFor();
  assert.equal(
    await currentRow.getAttribute('aria-label'),
    'Current tab, ' + sites.soundings.title + ', 3 copies',
  );
  assert.equal(await currentRow.locator('.tab-thumbnail').count(), 0);
  assert(!(await currentRow.innerText()).includes(sites.soundings.host + '.coast.test'));
  const destinationHeading = popup.locator('#results .destination-heading');
  await destinationHeading.waitFor();
  assert.equal(await destinationHeading.textContent(), 'Switch to');
  const headingTextLeft = await destinationHeading.evaluate((heading) => {
    const text = document.createRange();
    text.selectNodeContents(heading);
    return text.getBoundingClientRect().left;
  });
  assert.equal((await popup.locator('.origin-label').boundingBox()).x, headingTextLeft);
  const currentCheckbox = currentRow.getByRole('checkbox');
  const firstDestination = popup.locator('#results .result:not([data-origin])').first();
  const checkColumn = (await firstDestination.locator('.pick-tab').boundingBox()).x;
  assert.equal((await currentCheckbox.boundingBox()).x, checkColumn);
  assert.equal((await currentRow.boundingBox()).x, (await firstDestination.boundingBox()).x);
  assert.equal(
    (await currentRow.locator('.result-title').boundingBox()).x,
    (await firstDestination.locator('.result-title').boundingBox()).x,
  );
  const currentIcon = await currentRow.locator('.site-icon').boundingBox();
  const tile = await firstDestination.locator('.tab-visual').boundingBox();
  assert.equal(currentIcon.x + currentIcon.width / 2, tile.x + tile.width / 2);
  assert.equal(await currentRow.count(), 1);
  const currentRowId = await currentRow.getAttribute('id');
  const nextRowId = await highlighted.getAttribute('id');
  assert.notEqual(currentRowId, nextRowId);
  const checkboxOpacity = () =>
    currentCheckbox.evaluate((button) => getComputedStyle(button).opacity);
  await search.hover();
  assert.equal(await checkboxOpacity(), '1');
  const close = currentRow.getByRole('button', { name: 'Close ' + sites.soundings.title });
  const closeOpacity = () => close.evaluate((button) => getComputedStyle(button).opacity);
  assert.equal(await closeOpacity(), '1');
  const closeBounds = await close.boundingBox();
  await currentRow.hover();
  assert.equal(await checkboxOpacity(), '1');
  await search.hover();
  assert.match(await highlighted.locator('.enter-key').innerText(), /Switch/);
  await search.press('ArrowUp');
  assert.equal(await highlighted.getAttribute('id'), currentRowId);
  assert.equal(await popup.locator('#enter-label').textContent(), 'stay here');
  assert.equal(await closeOpacity(), '1');
  assert.deepEqual(await close.boundingBox(), closeBounds);
  assert.equal(await checkboxOpacity(), '1');
  await search.press('Control+Enter');
  assert.equal(await currentCheckbox.getAttribute('aria-checked'), 'true');
  assert.equal(
    await currentCheckbox.evaluate((button) => button.getBoundingClientRect().left),
    checkColumn,
  );
  await search.press('Control+Enter');
  await search.press('ArrowDown');
  assert.equal(await highlighted.getAttribute('id'), nextRowId);
  assert.equal(await currentRow.getAttribute('id'), currentRowId);
  await search.press('Control+Enter');
  await popup.locator('#bulk-bar').waitFor();
  assert.equal(await checkboxOpacity(), '1');
  await search.press('Control+Enter');
  await popup.locator('#bulk-bar').waitFor({ state: 'hidden' });
  assert.equal(await checkboxOpacity(), '1');
  await currentCheckbox.click();
  assert.equal(await currentCheckbox.getAttribute('aria-checked'), 'true');
  await currentCheckbox.click();
  await popup.locator('#bulk-bar').waitFor({ state: 'hidden' });
  await search.hover();
  await search.focus();
  await popup.waitForFunction(
    () => document.querySelectorAll('#results .tab-visual.has-thumbnail').length >= 2,
  );
  assert(
    await popup.locator('#results').evaluate((list) => {
      const bounds = list.getBoundingClientRect();
      return (
        [...list.querySelectorAll('.result:not([data-origin])')].filter((row) => {
          const box = row.getBoundingClientRect();
          return box.top >= bounds.top && box.bottom <= bounds.bottom;
        }).length >= 7
      );
    }),
    'The opening view with previews fits seven complete destinations below the current tab',
  );
  for (const theme of ['dark', 'light', 'chartroom', 'midnight']) {
    await options.locator('#theme').selectOption(theme);
    await popup.locator(`html[data-theme="${theme}"]`).waitFor();
    assert.equal(await currentRow.getAttribute('aria-selected'), 'false');
    await popup
      .locator('body')
      .screenshot({ path: join(output, `navigator-opening-${theme}.png`) });
  }
  await pages[3].bringToFront();
  await currentRow.getByText(sites['field-notes'].title, { exact: true }).waitFor();
  assert.equal(await currentRow.count(), 1);
  await search.fill('field notes');
  await currentRow.getByText('Current tab', { exact: true }).waitFor();
  assert.equal(await popup.locator('#results .destination-heading').count(), 0);
  await search.fill('soundings');
  await popup.waitForFunction(() => !document.querySelector('#results [aria-current="page"]'));
  await options.locator('#theme').selectOption('dark');
  await popup.bringToFront();
  await search.fill('coast');
  console.log(
    '✓ The opening view identifies the current page and Enter destination in every theme',
  );

  // A third group shares its title with a separate address. The disclosure must
  // preserve that distinction and keep the correct action next to each URL.
  const extra = await context.newPage();
  await extra.goto(urlFor('field-notes#east'));
  await popup.bringToFront();
  const overflow = popup.locator('#duplicate-overflow');
  await popup.locator('#duplicate-summary').click();
  await overflow.waitFor();
  await popup.locator('body').screenshot({ path: join(output, 'search-duplicate-actions.png') });
  const fieldGroups = popup
    .locator('.duplicate-page')
    .filter({ hasText: sites['field-notes'].title });
  assert.equal(await fieldGroups.count(), 2);
  const labels = await fieldGroups.locator('.duplicate-page-address').allTextContents();
  assert.equal(new Set(labels).size, 2);
  assert(labels.some((text) => text.includes('#east')));
  assert(await overflow.locator('button[data-duplicate-url]').first().isVisible());
  await extra.close();
  await popup.locator('#duplicate-summary').waitFor({ state: 'hidden' });

  const copies = (url) =>
    options.evaluate(
      async (url) => (await chrome.tabs.query({})).filter((tab) => tab.url === url).length,
      url,
    );
  const soundings = urlFor('soundings');
  const notes = urlFor('field-notes');
  await popup.locator(`#duplicate-pages button[data-duplicate-url="${soundings}"]`).click();
  const undo = popup.locator('.undo-latest .undo-restore');
  await undo.waitFor();
  assert.equal(await copies(soundings), 1);
  assert.equal(await copies(notes), 2);
  assert.equal(await copies(notes + '#east'), 1);
  await organize.filter({ hasText: /\(1 duplicated tab\)/ }).waitFor();
  await undo.click();
  await waitForOptionState(
    async (url) => (await chrome.tabs.query({})).filter((t) => t.url === url).length === 3,
    soundings,
  );
  await popup.bringToFront();
  await waitForOptionState(
    async (suffix) =>
      (await chrome.tabs.query({}))
        .filter((tab) => new URL(tab.url).hostname.endsWith(suffix))
        .every((tab) => tab.status === 'complete' && !tab.pendingUrl),
    hostSuffix,
  );
  await popup
    .locator('#close-search-duplicates', { hasText: 'Close all 3 duplicated tabs' })
    .click();
  await undo.waitFor();
  assert.equal(
    await undo.textContent(),
    'Restore 3 tabs',
    await popup.locator('#notice').textContent(),
  );
  assert.equal(await copies(soundings), 1);
  assert.equal(await copies(notes), 1);
  assert.equal(await copies(notes + '#east'), 1);
  assert(!context.pages().some((page) => page.url().includes('/review.html')));
  await organize.filter({ hasText: /^\s*Organize tabs\s*↗\s*$/ }).waitFor();
  await undo.click();
  await waitForOptionState(
    async (url) => (await chrome.tabs.query({})).filter((t) => t.url === url).length === 2,
    notes,
  );

  await options.bringToFront();
  await options.getByText('Manage preview privacy', { exact: true }).click();
  await options.locator('#preview-exclusions').fill('coast.test');
  await options.locator('#save-preview-exclusions').click();
  await options.getByText('Preview exclusions saved.', { exact: true }).waitFor();
  await popup.bringToFront();
  await popup.waitForFunction(() => document.querySelectorAll('img.tab-thumbnail').length === 0);
  await options.bringToFront();
  await setting.uncheck();
  await waitForOptionState(
    async () => !(await chrome.storage.local.get('settings')).settings.tabPreviews,
  );
  await popup.reload();
  await search.fill('coast');
  await popup.locator('#close-search-duplicates').waitFor();
  assert.equal(await popup.locator('.tab-thumbnail').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    `✓ Opt-in captures real page images for visited tabs, keeps favicons on others, and fits ${geometry.visible} full rows`,
  );
  console.log('✓ Per-page and combined duplicate cleanup keep fragment variants and support Undo');
} finally {
  await context.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(scratch, { recursive: true, force: true });
}
