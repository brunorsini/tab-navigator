import assert from 'node:assert/strict';
import { join } from 'node:path';
import { expect } from 'playwright/test';

// Runs after the age-based scenario, in its disposable, bookmark-enabled profile.
export async function checkOrganizerActions(page, output) {
  const tabs = () =>
    page.evaluate(async () =>
      (await chrome.tabs.query({})).map(({ id, url, pinned }) => ({ id, url, pinned })),
    );
  const ids = (items) => items.map((tab) => tab.id).sort((a, b) => a - b);
  const counts = (group, total) =>
    page
      .waitForFunction(
        ([group, total]) =>
          document.getElementById('scope-tab-count')?.dataset.count === String(group) &&
          document.getElementById('open-tab-total')?.dataset.count === String(total),
        [group, total],
        { timeout: 8000 },
      )
      .catch(async (error) => {
        const actual = await page.locator('#scope-counter').getAttribute('aria-label');
        throw new Error('Expected ' + group + ' of ' + total + ' open tabs, received ' + actual, {
          cause: error,
        });
      });
  const before = await tabs();
  const shopping = before.filter(
    (tab) => !tab.pinned && /^https:\/\/(atelier|supply)\.test\/products\//.test(tab.url),
  );
  const total = before.length;
  const groupCount = shopping.length;
  assert.equal(groupCount, 5, 'all five unpinned shopping fixtures must have finished reopening');
  const back = page.getByRole('button', { name: 'Back to all tabs', exact: true });
  await back.click();
  await page.locator('#map-modes [data-mode="topic"]').click();
  const shoppingRow = page.locator('.legend-row[data-group-key="topic:shopping"]');
  // Restored pages initially have pending navigations. Enter the group once
  // those pages have actually finished rejoining the live, top-level map.
  await shoppingRow
    .locator('.legend-drill b')
    .filter({ hasText: new RegExp('^' + groupCount + '$') })
    .waitFor({ timeout: 8000 });
  await shoppingRow.locator('.legend-drill').click();
  await counts(groupCount, total);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const organizerId = await page.evaluate(async () => (await chrome.tabs.getCurrent()).id);
  await page.evaluate(() => {
    // Observe real digit tracks. Looking for an in-flight animation after a
    // tab API call can miss the entire animation on a slow test machine.
    window.counterRolls = { group: 0, total: 0 };
    for (const [id, key] of [
      ['scope-tab-count', 'group'],
      ['open-tab-total', 'total'],
    ]) {
      const counter = document.getElementById(id);
      new MutationObserver((records) => {
        for (const record of records)
          for (const added of record.addedNodes)
            if (added.nodeType === Node.ELEMENT_NODE && added.querySelector('.tab-total-track'))
              window.counterRolls[key]++;
      }).observe(counter, { childList: true });
    }
  });
  const leaf = page.locator('#map [data-map-key*="/tabs:"]').first();
  const previewClose = page.locator('#map-peek [data-tab-action="close"]');
  await page.mouse.move(0, 0);
  await leaf.focus();
  await page.locator('#map-peek [aria-label^="Close 1 tab"]').waitFor({ timeout: 4000 });
  const labelBefore = await previewClose.getAttribute('aria-label');
  assert.match(labelBefore, /Close 1 tab/);
  await previewClose.focus();
  const outside = await page.evaluate(async () => (await chrome.tabs.create({ active: false })).id);
  await counts(groupCount, total + 1);
  if (await previewClose.isVisible()) {
    assert.equal(
      await previewClose.getAttribute('aria-label'),
      labelBefore,
      'refreshing a preview must never widen its close action from one tab to a larger group',
    );
  }
  const outsideRolls = await page.evaluate(() => ({ ...window.counterRolls }));
  assert.equal(outsideRolls.group, 0);
  assert.ok(outsideRolls.total > 0, 'only the total rolls when an outside tab opens');
  await page.evaluate((id) => chrome.tabs.remove(id), outside);
  await counts(groupCount, total);

  const folder = await page.evaluate(async () => {
    const [root] = await chrome.bookmarks.getTree();
    const parent =
      root.children.find((folder) => folder.folderType === 'other') || root.children[0];
    return (await chrome.bookmarks.create({ parentId: parent.id, title: 'Studio references' })).id;
  });
  const savedUrls = () =>
    page.evaluate(
      async (folder) => (await chrome.bookmarks.getChildren(folder)).map((n) => n.url),
      folder,
    );
  const dialog = page.locator('#bookmark-destination');
  const choose = page.locator('#destination-folder');
  const cancel = page.locator('#destination-cancel');
  const confirm = page.locator('#destination-confirm');
  const action = (row, name) => row.locator('[data-tab-action="' + name + '"]');
  const legend = page.locator('.legend-row[data-group-key="domain:atelier.test"]');
  const atelier = shopping.filter((tab) => tab.url.startsWith('https://atelier.test/'));
  await leaf.focus();
  await page.locator('#map-peek [data-tab-action="bookmark"]').click();
  await choose.selectOption(folder);
  await cancel.click();
  await action(legend, 'bookmark').click();
  await choose.selectOption(folder);
  await cancel.click();
  assert.deepEqual(await savedUrls(), [], 'canceling the chosen destination writes nothing');
  assert.deepEqual(ids(await tabs()), ids(before), 'canceling does not close any tab');
  const expectedUrls = [...new Set(atelier.map((tab) => tab.url))].sort();
  const branch = page.locator('details[data-path="shopping/atelier.test"]');
  const pageUrls = () =>
    branch.locator('.page-address').evaluateAll((nodes) => nodes.map((n) => n.title).sort());
  await expect.poll(pageUrls).toEqual(expectedUrls);
  await action(branch.locator('> summary'), 'bookmark').click();
  await expect(page.locator('#destination-summary')).toContainText('3 tabs · 2 distinct addresses');
  await choose.selectOption(folder);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await dialog.isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok(await confirm.isVisible());
  assert.equal(await choose.inputValue(), folder);
  await page.setViewportSize({ width: 1200, height: 820 });
  await page.screenshot({ path: join(output, 'organizer-bookmark-destination.png') });
  await confirm.click();
  await dialog.waitFor({ state: 'hidden' });
  try {
    await expect
      .poll(async () => (await savedUrls()).sort(), { timeout: 8000 })
      .toEqual(expectedUrls);
  } catch (error) {
    const details = {
      status: await page.locator('#status').textContent(),
      requested: await page.locator('#destination-summary').textContent(),
      chosen: await choose.inputValue(),
      folder,
      entries: await pageUrls(),
      saved: await savedUrls(),
    };
    throw new Error('Bookmark destination verification failed: ' + JSON.stringify(details), {
      cause: error,
    });
  }
  await counts(groupCount, total);
  const firstFolderBookmark = (await savedUrls()).length;
  await action(legend, 'bookmark').click();
  await choose.selectOption(folder);
  await confirm.click();
  await page
    .locator('#status')
    .filter({ hasText: /already|0 new bookmark/i })
    .waitFor();
  assert.equal((await savedUrls()).length, firstFolderBookmark, 'repeat saves reuse this folder');
  const supplies = page.locator('.legend-row[data-group-key="domain:supply.test"]');
  await action(supplies, 'bookmark').click();
  await choose.selectOption(folder);
  await page.locator('#destination-new-folder').fill('Studio supplies');
  await confirm.click();
  await page.locator('#status').filter({ hasText: '2 new bookmarks saved.' }).waitFor();
  const supplyFolder = await page.evaluate(async (id) => {
    const child = (await chrome.bookmarks.getChildren(id)).find(
      ({ title }) => title === 'Studio supplies',
    );
    return child?.id;
  }, folder);
  assert.ok(supplyFolder, 'the new folder is under the chosen parent');
  const lamp = page.locator('#tree .page').filter({
    has: page.locator('.page-address[title="https://atelier.test/products/field-lamp"]'),
  });
  await lamp.locator('[data-expand-copies]').click();
  const copy = page.locator('.individual-copy[data-tab-id]').first();
  await copy.waitFor();
  const closedId = Number(await copy.getAttribute('data-tab-id'));
  await action(copy, 'bookmark').click();
  await cancel.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await action(copy, 'close').scrollIntoViewIfNeeded();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1200, height: 820 });
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    const map = document.getElementById('map-view');
    window.scrollBy(
      0,
      map.getBoundingClientRect().top - document.getElementById('map-breadcrumb').offsetHeight,
    );
  });
  await page.screenshot({ path: join(output, 'organizer-scope-actions.png') });
  await page.locator('#preview').screenshot({ path: join(output, 'organizer-page-actions.png') });
  await action(copy, 'close').click();
  await counts(groupCount - 1, total - 1);
  assert.deepEqual(ids(await tabs()), ids(before.filter((tab) => tab.id !== closedId)));
  assert.ok(
    (await page.evaluate(() => window.counterRolls.group)) > 0,
    'closing one copy rolls both counts',
  );
  await page.locator('#organizer-undo .undo-latest .undo-restore').click();
  await counts(groupCount, total);
  assert.equal(
    await page.evaluate(
      async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id,
    ),
    organizerId,
  );

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const rollsBefore = await page.evaluate(() => ({ ...window.counterRolls }));
  const survivors = (await tabs()).filter((t) => !t.url.startsWith('https://atelier.test/'));
  await action(legend, 'close').click();
  await counts(groupCount - atelier.length, total - atelier.length);
  assert.deepEqual(ids(await tabs()), ids(survivors), 'site action closes its exact members only');
  assert.deepEqual(
    await page.evaluate(() => window.counterRolls),
    rollsBefore,
    'reduced motion uses stable digits',
  );
  await page.locator('#organizer-undo .undo-latest .undo-restore').click();
  await counts(groupCount, total);
  await page.locator('#view-duplicates').click();
  await counts(groupCount, total);
  const card = page
    .locator('.duplicate-card')
    .filter({ hasText: 'atelier.test/products/field-lamp' });
  await card.locator('.copy-more-actions').first().click();
  const menu = page.locator('.copy-action-menu:popover-open');
  await menu.getByRole('button', { name: /^Bookmark/ }).click();
  await cancel.click();
  await page.locator('#bookmark-shown').click();
  await cancel.click();
  const duplicate = card.locator('.copy-row').first();
  const duplicateId = Number(await duplicate.getAttribute('data-tab'));
  const beforeOne = await tabs();
  await duplicate.locator('.copy-more-actions').click();
  // A background tab opening and closing changes the counts while someone is
  // choosing an action. The menu must still target that same individual copy.
  const backgroundTab = await page.evaluate(
    async () => (await chrome.tabs.create({ active: false })).id,
  );
  await counts(groupCount, total + 1);
  await expect(menu).toBeVisible({ timeout: 2000 });
  await page.evaluate((id) => chrome.tabs.remove(id), backgroundTab);
  await counts(groupCount, total);
  await menu.getByRole('button', { name: 'Close this tab', exact: true }).click();
  await counts(groupCount - 1, total - 1);
  assert.deepEqual(ids(await tabs()), ids(beforeOne.filter((tab) => tab.id !== duplicateId)));
  await page.locator('#view-map').click();
  await page.locator('#organizer-undo .undo-latest .undo-restore').click();
  await counts(groupCount, total);

  const manager = await page.context().newPage();
  await manager.setViewportSize({ width: 1024, height: 380 });
  await manager.goto('chrome://bookmarks/?id=' + supplyFolder);
  await manager.getByText('Studio finishing wax', { exact: true }).waitFor();
  await manager.getByText('Handmade paper sampler', { exact: true }).waitFor();
  await manager.screenshot({ path: join(output, 'organizer-saved-bookmarks.png') });
  await manager.close();
  await page.bringToFront();
  await counts(groupCount, total);
}
