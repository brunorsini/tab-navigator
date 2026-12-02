import assert from 'node:assert/strict';
import { join } from 'node:path';
import { expect } from 'playwright/test';

export async function checkBookmarkSearchDenied(context, origin) {
  const popup = await context.newPage();
  try {
    // Headless Chrome cannot click its native permission dialog. Return the
    // browser's denial outcome on the real manifest, without granting access.
    await popup.addInitScript(() => {
      chrome.permissions.request = async () => false;
    });
    await popup.goto(origin + '/popup.html');
    await expect(popup.locator('#tab-count')).not.toHaveText('0');
    await popup.locator('#bookmarks-filter').click();
    await expect(popup.locator('#notice')).toHaveText(
      'Allow bookmark access to search saved pages.',
    );
    await expect(popup.locator('#bookmarks-filter')).toHaveAttribute('aria-pressed', 'false');
    await expect(popup.locator('#tabs-filter')).toHaveAttribute('aria-pressed', 'true');
    assert.equal(
      await popup.evaluate(() => chrome.permissions.contains({ permissions: ['bookmarks'] })),
      false,
    );
  } finally {
    await popup.close();
  }
}

// The organizer fixture already grants bookmark access in a disposable Chrome profile.
export async function checkBookmarkSearch(context, worker, output) {
  const origin = 'chrome-extension://' + new URL(worker.url()).host;
  const saved = await worker.evaluate(async () => {
    const [root] = await chrome.bookmarks.getTree();
    const folder = await chrome.bookmarks.create({
      parentId: root.children[0].id,
      title: 'Research shelf',
    });
    const url = 'https://reading.example/saved/field-guide';
    const bookmark = await chrome.bookmarks.create({
      parentId: folder.id,
      title: 'Field notes',
      url,
    });
    await chrome.bookmarks.create({
      parentId: folder.id,
      title: 'Map of the night sky',
      url: 'https://atlas.example/night-sky',
    });
    await chrome.bookmarks.create({
      parentId: folder.id,
      title: 'Museum reading list',
      url: 'https://library.example/reading-list',
    });
    return { id: bookmark.id, folderId: folder.id, url };
  });
  await context.route(saved.url, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Collection</title>' }),
  );
  const existing = await context.newPage();
  await existing.goto(saved.url);
  const popup = await context.newPage();
  const openSearch = async () => {
    await popup.goto(origin + '/popup.html');
    await expect(popup.locator('#bookmarks-filter')).toHaveAttribute('aria-pressed', 'false');
    await expect(popup.locator('#tab-count')).not.toHaveText('0');
    await popup.locator('#bookmarks-filter').click();
    await expect(popup.locator('#bookmarks-filter')).toHaveAttribute('aria-pressed', 'true');
  };
  try {
    await openSearch();
    const search = popup.locator('#search');
    const result = popup
      .locator('.result[data-kind="bookmark"]')
      .filter({ hasText: 'Field notes' });
    await search.fill('field notes');
    await expect(result).toHaveCount(1);
    await expect(result.locator('.pick-tab, .row-close')).toHaveCount(0);
    await expect(result).toContainText('Research shelf');
    await popup.locator('#tabs-filter').click();
    await search.fill('research shelf');
    await expect(result).toHaveCount(1);
    await worker.evaluate(
      (id) => chrome.bookmarks.update(id, { title: 'November 2026' }),
      saved.folderId,
    );
    await expect(result).toHaveCount(0);
    await search.fill('November 2026');
    await expect(popup.locator('.result[data-kind="bookmark"]')).toHaveCount(3);
    await popup.locator('main').screenshot({ path: join(output, 'bookmark-search.png') });
    await search.fill('reading.example');
    await expect(result).toHaveCount(1);
    await search.press('Enter');
    const querySaved = () => worker.evaluate((url) => chrome.tabs.query({ url }), saved.url);
    await expect.poll(async () => (await querySaved()).filter((tab) => tab.active).length).toBe(1);
    assert.equal((await querySaved()).length, 1);
    await existing.close();
    // Extension pages opened as ordinary tabs may remain open after window.close().
    const reopened = await context.newPage();
    try {
      await reopened.goto(origin + '/popup.html');
      await expect(reopened.locator('#tab-count')).not.toHaveText('0');
      await reopened.locator('#bookmarks-filter').click();
      await reopened.locator('#search').fill('field notes');
      await expect(
        reopened.locator('.result[data-kind="bookmark"]').filter({ hasText: 'Field notes' }),
      ).toHaveCount(1);
      await reopened.locator('#search').press('Enter');
      await expect.poll(async () => (await querySaved()).length).toBe(1);
      await worker.evaluate((id) => chrome.bookmarks.get(id), saved.id);
    } finally {
      if (!reopened.isClosed()) await reopened.close();
    }
  } finally {
    if (!existing.isClosed()) await existing.close();
    if (!popup.isClosed()) await popup.close();
    await context.unroute(saved.url);
    await worker.evaluate((id) => chrome.bookmarks.removeTree(id), saved.folderId);
  }
}
