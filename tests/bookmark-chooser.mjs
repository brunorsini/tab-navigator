import assert from 'node:assert/strict';
import { join } from 'node:path';
import { expect } from 'playwright/test';

export async function checkBookmarkChooser(context, worker, output) {
  const origin = 'chrome-extension://' + new URL(worker.url()).host;
  const version = await worker.evaluate(() => chrome.runtime.getManifest().version);
  const pages = [
    ['coast.example/tide-tables', 'North coast tide tables'],
    ['atlas.example/coastal-map', 'North coast map'],
    ['atlas.example/coastal-map', 'North coast map'],
  ];
  async function openPages(pages) {
    for (const [address, title] of pages) {
      const page = await context.newPage();
      await page.route('https://' + address, (route) =>
        route.fulfill({ contentType: 'text/html', body: '<title>' + title + '</title>' }),
      );
      await page.goto('https://' + address);
    }
  }
  async function openChooser(query, count) {
    const popup = await context.newPage();
    await popup.goto(origin + '/popup.html');
    await popup.locator('#search').fill(query);
    const picks = popup.locator('.result .pick-tab');
    await expect(picks).toHaveCount(count);
    for (const pick of await picks.all()) await pick.click();
    const [chooser] = await Promise.all([
      context.waitForEvent('page', (page) => page.url().includes('/bookmarks.html')),
      popup.locator('#bookmark-tabs').click(),
    ]);
    return chooser;
  }
  await openPages(pages);
  const chooser = await openChooser('north coast', 3);
  const checkbox = chooser.getByRole('checkbox', { name: 'Bookmark and close' });
  await expect(checkbox).not.toBeChecked();
  await expect(chooser.getByRole('button', { name: 'Save 2 bookmarks' })).toBeEnabled();
  await checkbox.check();
  await chooser.getByLabel('New subfolder').fill('Coastal research');
  await expect(chooser.locator('#save-bookmarks')).toHaveText('Bookmark and close 3 tabs');
  await chooser.reload();
  await expect(checkbox).toBeChecked();
  await expect(chooser.getByLabel('New subfolder')).toHaveValue('Coastal research');
  await chooser.evaluate(() => document.fonts.ready);
  await chooser.setViewportSize({ width: 900, height: 735 });
  await chooser.screenshot({ path: join(output, `bookmark-and-close-${version}.png`) });
  await chooser.locator('#save-bookmarks').click();
  await expect(chooser.locator('#bookmark-heading')).toHaveText('Saved to Chrome bookmarks');
  await expect(chooser.locator('#bookmark-notice')).toContainText('3 tabs closed.');
  const urls = new Set(pages.map(([address]) => 'https://' + address));
  const liveCount = (urls) =>
    worker.evaluate(
      async (urls) => (await chrome.tabs.query({})).filter((t) => urls.includes(t.url)).length,
      [...urls],
    );
  assert.equal(await liveCount(urls), 0);
  const stored = await worker.evaluate(async () => {
    const [folder] = await chrome.bookmarks.search({ title: 'Coastal research' });
    return {
      id: folder.id,
      urls: (await chrome.bookmarks.getChildren(folder.id)).map((b) => b.url),
    };
  });
  assert.deepEqual(new Set(stored.urls), urls);
  await expect(chooser.locator('#bookmark-undo .undo-restore')).toBeVisible();
  await chooser.screenshot({ path: join(output, `bookmark-and-close-saved-${version}.png`) });
  await chooser.locator('#bookmark-undo .undo-restore').click();
  await expect(chooser.locator('#bookmark-notice')).toHaveText('3 tabs restored.');
  assert.equal(await liveCount(urls), 3);
  await chooser.close();
  const archivePages = [
    ['coast.example/harbor-tides', 'Harbor tide tables'],
    ['atlas.example/harbor-map', 'Harbor map'],
    ['atlas.example/harbor-map', 'Harbor map'],
  ];
  const archiveUrls = new Set(archivePages.map(([address]) => 'https://' + address));
  await openPages(archivePages);
  const cancelled = await openChooser('harbor', 3);
  await expect(cancelled.locator('#bookmark-destination')).toHaveValue(stored.id);
  await cancelled.locator('#bookmark-destination').selectOption({
    value: await worker.evaluate(async () => (await chrome.bookmarks.getTree())[0].children[0].id),
  });
  await cancelled.getByRole('button', { name: 'Cancel', exact: true }).click();
  const monthly = await openChooser('harbor', 3);
  await expect(monthly.locator('#bookmark-destination')).toHaveValue(stored.id);
  await expect(monthly.locator('#bookmark-destination option').first()).toHaveAttribute(
    'value',
    stored.id,
  );
  await expect(monthly.locator('#bookmark-name')).toHaveValue('');
  await expect(monthly.locator('#bookmark-close')).not.toBeChecked();
  const shortcut = monthly.locator('#bookmark-monthly');
  await expect(shortcut).toBeEnabled();
  const month = await monthly.evaluate(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  await expect(monthly.locator('#bookmark-monthly-path')).toContainText(month);
  await monthly.setViewportSize({ width: 900, height: 890 });
  await monthly.evaluate(() => document.fonts.ready);
  await monthly.screenshot({
    path: join(output, `monthly-bookmarks-${version}.png`),
  });

  // Pin one copy after the chooser opens: its bookmark should be verified, but the tab stays open.
  await worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    await chrome.tabs.update(tab.id, { pinned: true });
  }, 'https://' + archivePages[1][0]);
  await shortcut.click();
  await expect(monthly.locator('#bookmark-heading')).toHaveText('Saved to Chrome bookmarks');
  await expect(monthly.locator('#bookmark-intro')).toContainText(month);
  await expect(monthly.locator('#bookmark-notice')).toContainText('2 tabs closed.');
  assert.equal(await liveCount(archiveUrls), 1);
  await expect(monthly.locator('#bookmark-undo .undo-restore')).toBeVisible();
  await monthly.setViewportSize({ width: 900, height: 510 });
  await monthly.screenshot({
    path: join(output, `monthly-bookmarks-saved-${version}.png`),
  });
  await monthly.close();

  async function savedMonth() {
    return worker.evaluate(async (month) => {
      const [root] = await chrome.bookmarks.getTree();
      const other = root.children.find((node) => node.folderType === 'other');
      const parents = other.children.filter((node) => !node.url && node.title === 'TabNavigator');
      const folders = parents.flatMap((parent) =>
        parent.children.filter((node) => !node.url && node.title === month),
      );
      return {
        parents: parents.length,
        folders: folders.map((folder) => ({
          id: folder.id,
          urls: folder.children.map((page) => page.url),
        })),
      };
    }, month);
  }
  const saved = await savedMonth();
  assert.equal(saved.parents, 1);
  assert.equal(saved.folders.length, 1);
  assert.deepEqual(saved.folders[0].urls.toSorted(), [...archiveUrls].sort());
  const reuse = await openChooser('harbor', 1);
  await expect(reuse.locator('#bookmark-destination')).toHaveValue(saved.folders[0].id);
  await reuse.locator('#bookmark-monthly').click();
  await expect(reuse.locator('#bookmark-heading')).toHaveText('Saved to Chrome bookmarks');
  assert.deepEqual(await savedMonth(), saved);
  await reuse.close();

  const search = await context.newPage();
  await search.goto(origin + '/popup.html');
  await search.locator('#bookmarks-filter').click();
  await search.locator('#tabs-filter').click();
  await search.locator('#search').fill(month);
  for (const [, title] of new Map(archivePages)) {
    const match = search.locator('.result[data-kind="bookmark"]').filter({ hasText: title });
    await expect(match).toHaveCount(1);
    await expect(match).toContainText(month);
  }
  await search.close();
}
