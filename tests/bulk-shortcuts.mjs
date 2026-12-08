import assert from 'node:assert/strict';
import { join } from 'node:path';
import { expect } from 'playwright/test';

export async function checkBulkShortcuts(context, worker, base, output) {
  const host = 'field-guide.example';
  const titles = ['North coast tide tables', 'North coast walking map', 'North coast field notes'];
  const urls = titles.map((_, i) => `https://${host}/${['tides', 'map', 'notes'][i]}`);
  await context.route(`https://${host}/**`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<title>${titles[urls.indexOf(route.request().url())]}</title>`,
    }),
  );
  for (const url of urls) await (await context.newPage()).goto(url);
  const live = () =>
    worker.evaluate(
      async (host) =>
        (await chrome.tabs.query({})).filter((tab) => tab.url?.startsWith(`https://${host}/`)),
      host,
    );
  async function openPopup() {
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 620, height: 600 });
    await popup.goto(base + '/popup.html');
    await popup.locator('#search').fill('north coast');
    await expect(popup.locator('.result .pick-tab')).toHaveCount(3);
    return popup;
  }
  async function select(popup, index) {
    await popup
      .getByRole('option')
      .filter({ hasText: titles[index] })
      .getByRole('checkbox')
      .click();
  }
  const popup = await openPopup();
  const mod = await popup.evaluate(() => (/Mac/.test(navigator.platform) ? 'Control+Meta' : 'Alt'));
  const search = popup.locator('#search');
  const groupPanel = popup.locator('#action-panel');
  const press = (key) => search.press(`${mod}+${key}`);
  await press('g');
  await expect(groupPanel).toBeHidden();
  await select(popup, 0);
  const split = popup.locator('#split-tabs');
  await expect(split).toHaveAttribute('aria-disabled', 'true');
  await press('s');
  await expect(popup.locator('#selection-count')).toHaveText('1 selected');
  await select(popup, 1);
  for (const button of await popup.locator('#bulk-bar button').all()) {
    await expect(button.locator('kbd')).toBeVisible();
    assert((await button.getAttribute('aria-keyshortcuts'))?.length);
  }
  await popup.locator('#search').hover();
  await popup.locator('main').screenshot({ path: join(output, 'selected-tab-shortcuts.png') });
  await popup
    .locator('.footer')
    .screenshot({ path: join(output, 'selected-tab-shortcut-bar.png') });

  // Real keystrokes from the search box. A held key or an IME must never trigger Close.
  for (const protectedEvent of [{ repeat: true }, { isComposing: true }]) {
    await search.dispatchEvent('keydown', {
      key: 'x',
      code: 'KeyX',
      ctrlKey: mod.includes('Control'),
      metaKey: mod.includes('Meta'),
      altKey: mod === 'Alt',
      bubbles: true,
      cancelable: true,
      ...protectedEvent,
    });
  }
  await press('g');
  await expect(groupPanel).toBeVisible();
  await popup.locator('#new-name').fill('Coast references');
  await popup.locator('#new-name').press(`${mod}+x`);
  await expect(groupPanel).toBeVisible();
  await popup.locator('#action-confirm').click();
  await expect
    .poll(async () => {
      const tabs = await live();
      return (
        tabs.length === 3 &&
        tabs[0].groupId >= 0 &&
        tabs[0].groupId === tabs[1].groupId &&
        tabs[2].groupId < 0
      );
    })
    .toBe(true);
  await popup.close();

  const bookmarks = await openPopup();
  await select(bookmarks, 0);
  await select(bookmarks, 1);
  const [chooser] = await Promise.all([
    context.waitForEvent('page', (page) => page.url().startsWith(base + '/bookmarks.html?')),
    bookmarks.locator('#search').press(`${mod}+b`),
  ]);
  const selectedUrls = await chooser.evaluate(async () => {
    const key = 'bookmarkDraft:' + new URL(location.href).searchParams.get('draft');
    return (await chrome.storage.local.get(key))[key].tabs.map((tab) => tab.url);
  });
  assert.deepEqual(selectedUrls.sort(), urls.slice(0, 2).sort());
  await chooser.locator('#discard-draft').click();

  const pair = await openPopup();
  await select(pair, 0);
  await select(pair, 1);
  if (await worker.evaluate(() => typeof chrome.tabs.createSplit === 'function')) {
    await expect(pair.locator('#split-tabs')).toHaveAttribute('aria-disabled', 'false');
    await pair.locator('#search').press(`${mod}+s`);
    await expect
      .poll(async () => {
        const tabs = await live();
        return (
          Number.isInteger(tabs[0].splitViewId) &&
          tabs[0].splitViewId >= 0 &&
          tabs[1].splitViewId === tabs[0].splitViewId &&
          tabs[2].splitViewId !== tabs[0].splitViewId
        );
      })
      .toBe(true);
  } else {
    await expect(pair.locator('#split-tabs')).toHaveAttribute('aria-disabled', 'true');
    await pair.close();
  }
  const close = await openPopup();
  await select(close, 0);
  await select(close, 1);
  await close.locator('#search').press(`${mod}+x`);
  await expect.poll(async () => (await live()).map((tab) => tab.url)).toEqual([urls[2]]);
  await expect(close.locator('.undo-latest')).toContainText('Closed 2 tabs');
  await close.close();
}
