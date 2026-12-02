import assert from 'node:assert/strict';
import test from 'node:test';
import {
  duplicateCopyCounts,
  duplicateSummary,
  eligibleMapTabs,
  mapGroups,
} from '../extension/lib/organizer-map.js';

const day = 86_400_000;
const now = Date.UTC(2026, 10, 30);
function tab(tabId, url, extra = {}) {
  return { tabId, url, lastAccessed: now, ...extra };
}

test('the map includes individual unpinned web tabs without modifying the snapshot', () => {
  const first = tab(1, 'https://example.org'),
    second = tab(2, 'https://example.org', { discarded: true });
  const snapshot = [
    first,
    second,
    tab(3, 'https://example.org', { pinned: true }),
    tab(4, 'https://example.org', { incognito: true }),
    tab(5, 'chrome://history/'),
    tab(6, 'file:///sample.txt'),
    tab(7, 'https://'),
  ];
  assert.deepEqual(eligibleMapTabs(snapshot), [first, second]);
  for (const mode of ['domain', 'topic', 'age']) {
    const [parent] = mapGroups(snapshot, mode, now);
    assert.equal(parent.tabs.length, 2);
    assert.strictEqual(parent.tabs[0], first);
    assert.strictEqual(parent.tabs[1], second);
    assert.equal(parent.children.length, mode === 'domain' ? 0 : 1);
    if (parent.children.length) assert.deepEqual(parent.children[0].tabs, [first, second]);
  }
});

test('international marketplaces group under Shopping, while impersonating hosts stay separate', () => {
  const snapshot = [
    tab(1, 'https://smile.amazon.co.uk/'),
    tab(2, 'https://www.amazon.com.br/'),
    tab(3, 'https://produto.mercadolivre.com.br/MLB-123'),
    tab(4, 'https://listado.mercadolibre.com.mx/teclado'),
    tab(5, 'https://www.mercadolibre.cl/'),
    tab(6, 'https://www.amazon.com.br.example.org/'),
    tab(7, 'https://notmercadolibre.com.mx/'),
  ];
  const [shopping, other] = mapGroups(snapshot, 'topic');
  assert.equal(shopping.key, 'topic:shopping');
  assert.equal(shopping.label, 'Shopping');
  assert.deepEqual(shopping.tabs, snapshot.slice(0, 5));
  assert.deepEqual(other.tabs, snapshot.slice(5));
  assert.deepEqual(
    shopping.children.map((entry) => entry.key),
    [
      'topic:shopping/domain:amazon.co.uk',
      'topic:shopping/domain:amazon.com.br',
      'topic:shopping/domain:mercadolibre.cl',
      'topic:shopping/domain:mercadolibre.com.mx',
      'topic:shopping/domain:mercadolivre.com.br',
    ],
  );
});

test('age boundaries are exclusive at each upper limit and duplicates retain independent ages', () => {
  const sameUrl = 'https://www.amazon.com/dp/sample';
  const ages = [
    0,
    7 * day - 1,
    7 * day,
    30 * day - 1,
    30 * day,
    90 * day - 1,
    90 * day,
    180 * day - 1,
    180 * day,
    730 * day,
  ];
  const snapshot = ages.map((elapsed, index) =>
    tab(index, sameUrl, { lastAccessed: now - elapsed }),
  );
  for (const time of [0, undefined, NaN, -1]) {
    snapshot.push(
      tab(snapshot.length, sameUrl, { lastAccessed: time, createdAt: now - 500 * day }),
    );
  }
  const groups = mapGroups(snapshot, 'age', now);
  assert.deepEqual(
    groups.map(({ label, tabs }) => [label, tabs.map(({ tabId }) => tabId)]),
    [
      ['Last 7 days', [0, 1]],
      ['7–29 days', [2, 3]],
      ['1–3 months', [4, 5]],
      ['3–6 months', [6, 7]],
      ['6 months or older', [8, 9]],
      ['Unknown', [10, 11, 12, 13]],
    ],
  );
  for (const group of groups) {
    assert.equal(group.children.length, 1);
    assert.equal(group.children[0].key, group.key + '/topic:shopping');
    assert.deepEqual(group.children[0].tabs, group.tabs);
  }
});

test('Google services distinguish search results, product hosts, and shared editor paths', () => {
  const urls = [
    'www.google.com/search?q=orchids',
    'google.com.br/search/?q=orquídeas',
    'www.google.co.uk/search?q=orchids&tbm=isch',
    'photos.google.com/search/orchids',
    'notebooklm.google.com/notebook/42',
    'mail.google.com/mail/u/0/',
    'docs.google.com/document/d/letter',
    'docs.google.com/spreadsheets/d/budget',
    'docs.google.com/presentation/d/slides',
    'www.google.com/maps/place/Garden',
    'www.google.com/url?q=orchids',
    'www.google.com/search?q=%20',
    'www.google.com/search/results?q=orchids',
    'images.example.google.com/search?q=orchids',
    'photos.google.com.example.org/search?q=orchids',
    'google.dev/search?q=orchids',
  ];
  const groups = mapGroups(
    urls.map((url, i) => tab(i, 'https://' + url)),
    'service',
  );
  const ids = Object.fromEntries(
    groups.map((group) => [group.label, group.tabs.map((t) => t.tabId)]),
  );
  assert.deepEqual(ids, {
    'Google Search': [0, 1, 2],
    'Google Photos': [3],
    NotebookLM: [4],
    Gmail: [5],
    'Google Docs': [6],
    'Google Sheets': [7],
    'Google Slides': [8],
    'Google Maps': [9],
    'Other Google pages': [10, 11, 12, 13],
    'example.org': [14],
    'google.dev': [15],
  });
});

test('site mode respects private suffixes, and topic mode distinguishes site functions', () => {
  const snapshot = [
    tab(1, 'http://one.github.io/'),
    tab(2, 'https://two.github.io/'),
    tab(3, 'https://docs.google.com/document/d/test'),
    tab(4, 'https://www.example.org/articles/poetry'),
    tab(5, 'https://www.reddit.com/r/poetry'),
    tab(6, 'https://m.youtube.com/watch?v=sample'),
    tab(7, 'https://news.google.com/'),
  ];
  const domains = mapGroups(snapshot, 'domain');
  assert.deepEqual(
    domains.map(({ tabs }) => tabs.length),
    [2, 1, 1, 1, 1, 1],
  );
  assert.ok(domains.some((group) => group.label === 'one.github.io'));
  assert.ok(domains.some((group) => group.label === 'two.github.io'));
  assert.deepEqual(
    domains[0].children.map((group) => [group.key, group.tabs.map((t) => t.tabId)]),
    [
      ['domain:google.com/service:google-docs', [3]],
      ['domain:google.com/service:google-news', [7]],
    ],
  );
  assert.ok(domains.slice(1).every((group) => !group.children.length));
  const topics = mapGroups(snapshot, 'topic');
  assert.deepEqual(
    topics.map(({ label, tabs }) => [label, tabs.length]),
    [
      ['Other sites', 2],
      ['Reading', 2],
      ['Social', 1],
      ['Watch', 1],
      ['Work', 1],
    ],
  );
  assert.deepEqual(mapGroups([], 'age'), []);
});

test('a slice distinguishes duplicated tabs here from copies outside it, including pinned tabs', () => {
  const first = 'https://youtube.com/watch?v=first';
  const second = 'https://youtube.com/watch?v=second';
  const copies = [
    tab(1, first),
    tab(2, first),
    tab(3, first),
    tab(4, second),
    tab(5, second),
    tab(6, first, { pinned: true }),
    tab(7, second),
    tab(8, first + '&t=10'),
    tab(9, second + '#comments'),
    tab(10, first, { pendingUrl: second }),
    tab(11, first, { incognito: true }),
  ].map((t) => ({ ...t, title: 'Identical title' }));
  const index = duplicateCopyCounts(copies);
  assert.deepEqual([...index.entries()].sort(), [
    [first, 4],
    [second, 3],
  ]);
  assert.deepEqual(duplicateSummary(copies.slice(0, 5), index), {
    extra: 3,
    repeated: 2,
    outside: 2,
  });
  assert.deepEqual(duplicateSummary([copies[0]], index), { extra: 0, repeated: 0, outside: 3 });
  assert.deepEqual(duplicateSummary(copies.slice(7), index), { extra: 0, repeated: 0, outside: 0 });
  assert.deepEqual(duplicateSummary(copies, index), { extra: 5, repeated: 2, outside: 0 });
  assert.deepEqual(
    eligibleMapTabs(copies).map((t) => t.tabId),
    [1, 2, 3, 4, 5, 7, 8, 9],
  );
});
