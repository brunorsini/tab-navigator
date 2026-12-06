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
  for (const [address, title] of pages) {
    const page = await context.newPage();
    await page.route('https://' + address, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>' + title + '</title>' }),
    );
    await page.goto('https://' + address);
  }
  const popup = await context.newPage();
  await popup.goto(origin + '/popup.html');
  await popup.locator('#search').fill('north coast');
  const picks = popup.locator('.result .pick-tab');
  await expect(picks).toHaveCount(3);
  for (const pick of await picks.all()) await pick.click();
  const [chooser] = await Promise.all([
    context.waitForEvent('page', (page) => page.url().includes('/bookmarks.html')),
    popup.locator('#bookmark-tabs').click(),
  ]);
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
  const liveCount = () =>
    worker.evaluate(
      async (urls) => (await chrome.tabs.query({})).filter((t) => urls.includes(t.url)).length,
      [...urls],
    );
  assert.equal(await liveCount(), 0);
  const stored = await worker.evaluate(async () => {
    const [folder] = await chrome.bookmarks.search({ title: 'Coastal research' });
    return (await chrome.bookmarks.getChildren(folder.id)).map((b) => b.url);
  });
  assert.deepEqual(new Set(stored), urls);
  await expect(chooser.locator('#bookmark-undo .undo-restore')).toBeVisible();
  await chooser.screenshot({ path: join(output, `bookmark-and-close-saved-${version}.png`) });
  await chooser.locator('#bookmark-undo .undo-restore').click();
  await expect(chooser.locator('#bookmark-notice')).toHaveText('3 tabs restored.');
  assert.equal(await liveCount(), 3);
  await chooser.close();
}
