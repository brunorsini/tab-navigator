import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'playwright/test';

export async function checkCollapsibleDomains(context, worker, origin, output) {
  const videos = Array.from(
    { length: 380 },
    (_, index) => `https://www.youtube.com/watch?v=coastal-survey-${index + 1}`,
  );
  const articles = [
    ['https://journal.example/youtube', 'How we caption our YouTube field recordings'],
    ['https://library.example/youtube', 'An archive of YouTube wildlife films'],
  ];
  const titles = new Map([
    ['https://www.youtube.com/@coast', 'YouTube'],
    [videos.at(-6), 'A guide to coastal birds — YouTube'],
    [videos.at(-5), 'Sound mapping at low tide — YouTube'],
    [videos.at(-4), 'The oyster reef survey — YouTube'],
    [videos.at(-3), 'Recording the dawn chorus — YouTube'],
    [videos.at(-2), 'Field notes from the salt marsh — YouTube'],
    [videos.at(-1), 'Following the spring tide — YouTube'],
    ...articles,
  ]);
  const icon = await readFile(new URL('fixtures/favicons/youtube.ico', import.meta.url));
  const isFixture = (url) => titles.has(url.href);
  await context.route(isFixture, (route) => {
    const url = new URL(route.request().url());
    const link =
      url.hostname === 'www.youtube.com'
        ? `<link rel="icon" href="data:image/x-icon;base64,${icon.toString('base64')}">`
        : '';
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><title>${titles.get(url.href)}</title>${link}`,
    });
  });
  const page = await context.newPage();
  let opened;
  try {
    await worker.evaluate(
      (urls) => Promise.all(urls.map((url) => chrome.history.addUrl({ url }))),
      videos.filter((url) => !titles.has(url)),
    );
    for (const url of titles.keys()) await page.goto(url);
    await page.goto(origin + '/popup.html');
    const search = page.locator('#search');
    const total = page.locator('#result-total');
    await expect(page.locator('#tab-count')).not.toHaveText('0');
    await page.locator('#history-filter').click();
    await page.locator('#tabs-filter').click();
    await search.fill('youtube');
    const disclosure = (name) => page.getByRole('button', { name });
    const youtube = disclosure(/youtube\.com/i);
    const exact = disclosure(/Exact matches/i);
    const articlesInView = page.getByRole('option').filter({ hasText: /\.example\/youtube/ });
    await expect(total).toHaveText('383 history results*');
    await expect(youtube).toHaveAttribute('aria-expanded', 'true');
    await expect(youtube).toContainText('380');
    await expect(articlesInView).toHaveCount(0);
    await page.locator('main').screenshot({ path: join(output, 'domain-groups-expanded.png') });

    await youtube.click();
    await expect(youtube).toHaveAttribute('aria-expanded', 'false');
    await expect(search).toBeFocused();
    await expect(youtube).toContainText('380');
    await expect(total).toHaveText('383 history results*');
    await expect(articlesInView).toHaveCount(2);
    assert.equal(await page.locator('#results').evaluate((list) => list.scrollTop), 0);
    await page.locator('main').screenshot({ path: join(output, 'domain-groups-collapsed.png') });

    await youtube.press('Space');
    await expect(youtube).toHaveAttribute('aria-expanded', 'true');
    await expect(youtube).toBeFocused();
    await expect(articlesInView).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(youtube).toHaveAttribute('aria-expanded', 'false');
    await search.fill('wildlife');
    await expect(page.getByRole('option')).toHaveCount(1);
    await expect(page.getByRole('option')).toContainText('wildlife');
    await search.fill('youtube');
    await expect(youtube).toHaveAttribute('aria-expanded', 'true');
    await youtube.click();
    await exact.click();
    await expect(page.getByRole('option')).toHaveCount(2);

    const journal = disclosure(/journal\.example/);
    const library = disclosure(/library\.example/);
    await journal.click();
    await library.click();
    await expect(page.getByRole('option')).toHaveCount(0);
    await search.press('Enter');
    await expect(library).toHaveAttribute('aria-expanded', 'false');
    await expect(search).not.toHaveAttribute('aria-activedescendant', /.+/);

    await journal.click();
    await library.click();
    await search.press('ArrowDown');
    const active = page.getByRole('option', { selected: true });
    await expect(active).toContainText('.example/youtube');
    const address = 'https://' + (await active.locator('.result-url').textContent());
    const destination = context.waitForEvent('page');
    await search.press('Enter');
    opened = await destination;
    await opened.waitForURL(address);
  } finally {
    if (opened) await opened.close();
    if (!page.isClosed()) await page.close();
    await context.unroute(isFixture);
    await worker.evaluate(
      (urls) => Promise.all(urls.map((url) => chrome.history.deleteUrl({ url }))),
      [...new Set([...videos, ...titles.keys()])],
    );
  }
}
