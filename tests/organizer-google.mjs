import assert from 'node:assert/strict';
import { join } from 'node:path';

async function checkSearchSelection(organizer, output) {
  const preview = organizer.locator('#preview');
  const selectAll = preview.getByRole('button', { name: 'Select all', exact: true });
  const clear = preview.getByRole('button', { name: 'Clear', exact: true });
  const rows = preview.locator('.page');
  const checkbox = (index) => rows.nth(index).getByRole('checkbox');
  const checked = () =>
    rows
      .locator('input')
      .evaluateAll((boxes) => boxes.flatMap((box, i) => (box.checked ? [i] : [])));
  assert.ok(await selectAll.isDisabled());
  await clear.click();
  assert.deepEqual(await checked(), []);
  assert.ok(await clear.isDisabled());
  await checkbox(5).click(); // Independent selection beyond the range.
  await checkbox(3).click();
  await checkbox(0).click();
  await rows
    .nth(3)
    .locator('label span')
    .first()
    .click({ modifiers: ['Shift'] });
  assert.deepEqual(
    await checked(),
    [0, 1, 2, 3, 5],
    'Shift-clicking a checked title fills the gap',
  );
  await clear.click();
  await checkbox(4).click();
  await checkbox(1).click({ modifiers: ['Shift'] });
  assert.deepEqual(
    await checked(),
    [1, 2, 3, 4],
    'ranges work backwards through the displayed list',
  );
  assert.equal(await preview.locator('#selection').textContent(), '4 tabs selected');
  await organizer.setViewportSize({ width: 1160, height: 650 });
  await organizer.evaluate(() => {
    const preview = document.getElementById('preview');
    const breadcrumb = document.getElementById('map-breadcrumb');
    window.scrollBy(0, preview.getBoundingClientRect().top - breadcrumb.offsetHeight - 12);
  });
  await organizer.mouse.move(0, 0);
  await organizer.screenshot({ path: join(output, 'organizer-range-selection.png') });
  await selectAll.click();
  assert.deepEqual(await checked(), [0, 1, 2, 3, 4, 5]);
  await checkbox(1).click();
  await checkbox(3).press('Shift+Space');
  assert.deepEqual(await checked(), [0, 4, 5], 'an unchecked anchor clears the range by keyboard');
  await clear.click();
  assert.deepEqual(await checked(), []);
  assert.ok(await preview.locator('#close-only').isDisabled());
  await checkbox(4).click({ modifiers: ['Shift'] });
  assert.deepEqual(await checked(), [4], 'Clear resets the previous range anchor');
}

// Runs in the map suite's isolated Chrome profile with the production manifest.
export async function checkGoogleServices(context, organizer, output) {
  const searches = [
    ['www.google.com/search?q=field+recorders', 'Field recorders – Google Search'],
    ['www.google.com/search?q=night+photography', 'Night photography – Google Search'],
    ['www.google.com/search?q=fortaleza', 'Fortaleza – Google Search'],
    ['www.google.com/search?q=tide+tables', 'Tide tables – Google Search'],
    ['www.google.com/search?q=coastal+birds', 'Coastal birds – Google Search'],
    ['www.google.com/search?q=walking+trails', 'Walking trails – Google Search'],
  ];
  const samples = [
    ...searches,
    ['photos.google.com/album/coast', 'Coastal field trip – Google Photos'],
    ['photos.google.com/search/beach', 'Beach photos – Google Photos'],
    ['notebooklm.google.com/notebook/field-notes', 'Field notes – NotebookLM'],
    ['docs.google.com/spreadsheets/d/trip', 'Trip budget – Google Sheets'],
    ['www.google.com/maps/place/Fortaleza', 'Fortaleza – Google Maps'],
    ['mail.google.com/mail/u/0/', 'Inbox – Gmail'],
  ];
  for (const [address, title] of samples) {
    const tab = await context.newPage();
    const url = 'https://' + address;
    await tab.route(url, (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<title>' + title + '</title>',
      }),
    );
    await tab.goto(url);
  }
  await organizer.bringToFront();
  if (await organizer.locator('#back-to-all').isVisible())
    await organizer.locator('#back-to-all').click();
  const lens = (name) => organizer.locator('#map-modes').getByRole('button', { name, exact: true });
  const group = (key) => organizer.locator('#map-legend [data-group-key="' + key + '"]');
  assert.equal(await lens('Services').isVisible(), false);
  await lens('Site').click();
  const site = group('domain:google.com')
    .locator('.legend-drill')
    .filter({ hasText: String(samples.length) });
  await site.waitFor();
  const searchWedge = organizer.locator(
    '#map [data-map-key="domain:google.com/service:google-search"]',
  );
  assert.equal(await searchWedge.getAttribute('data-depth'), '1');
  await searchWedge.focus();
  await organizer
    .locator('#map-peek [data-tab-action="close"]')
    .filter({ hasText: 'Close all ' + searches.length })
    .waitFor();
  await searchWedge.press('Enter');
  assert.equal(await organizer.locator('#scope-location').innerText(), 'Google Search');
  assert.equal(
    await organizer.locator('#scope-tab-count').getAttribute('data-count'),
    String(searches.length),
  );
  await organizer.goBack();
  await site.click();
  const search = group('service:google-search');
  await search.waitFor();
  assert.equal(await lens('Services').getAttribute('aria-pressed'), 'true');
  assert.equal(await organizer.locator('#legend-title').innerText(), 'Google services');
  assert.equal(await search.locator('.legend-drill b').innerText(), String(searches.length));
  for (const key of ['google-photos', 'notebooklm', 'google-sheets', 'google-maps', 'gmail']) {
    const row = group('service:' + key);
    assert.ok(await row.locator('[data-tab-action="bookmark"]').isVisible());
    assert.ok(await row.locator('[data-tab-action="close"]').isVisible());
  }
  await search.locator('.legend-drill').click();
  assert.equal(await organizer.locator('#scope-location').innerText(), 'Google Search');
  await checkSearchSelection(organizer, output);
  await organizer.goBack();
  await search.waitFor();
  // A pre-Services history entry keeps its chosen lens and gains the new option.
  await lens('Age').click();
  await organizer.evaluate(() => {
    const state = history.state;
    delete state.trail.at(-1).googleSite;
    history.replaceState(state, '');
  });
  await organizer.reload();
  await lens('Services').waitFor();
  assert.equal(await lens('Age').getAttribute('aria-pressed'), 'true');
  await lens('Services').click();
  await organizer.setViewportSize({ width: 390, height: 844 });
  assert.ok(await organizer.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await organizer.setViewportSize({ width: 1100, height: 680 });
  await organizer.evaluate(() =>
    window.scrollBy(0, document.getElementById('map-breadcrumb').getBoundingClientRect().top),
  );
  await organizer.mouse.move(0, 0);
  await organizer.screenshot({ path: join(output, 'google-services.png') });
  const allTabs = () =>
    organizer.evaluate(async () =>
      (await chrome.tabs.query({})).map(({ id, url }) => ({ id, url })),
    );
  const before = await allTabs();
  const searchUrls = new Set(searches.map(([address]) => 'https://' + address));
  const expectedIds = before.filter((t) => !searchUrls.has(t.url)).map((t) => t.id);
  await search
    .getByRole('button', { name: 'Close all ' + searches.length + ' tabs · Google Search' })
    .click();
  await organizer
    .locator('#status')
    .filter({ hasText: searches.length + ' tabs closed.' })
    .waitFor();
  assert.deepEqual(
    (await allTabs()).map((t) => t.id),
    expectedIds,
  );
  assert.equal(await search.count(), 0);
  assert.equal(await group('service:google-photos').locator('.legend-drill b').innerText(), '2');
  assert.equal(await group('service:notebooklm').locator('.legend-drill b').innerText(), '1');
  assert.equal(await organizer.locator('#scope-tab-count').getAttribute('data-count'), '6');
  await organizer.mouse.move(0, 0);
  await organizer.waitForFunction(() => !document.querySelector('#scope-counter .tab-total-track'));
  await organizer.screenshot({ path: join(output, 'google-services-after-close.png') });
  console.log(
    'Google services, Shift-click range selection, Clear, legacy scope navigation, and closing only search results passed.',
  );
}
