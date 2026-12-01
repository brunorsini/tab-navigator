import test from 'node:test';
import assert from 'node:assert/strict';
import { duplicateAddressHints } from '../extension/lib/search-duplicates.js';
import {
  duplicateGroups,
  defaultClosures,
  duplicateClosePlan,
  refreshClosures,
  searchDuplicateGroups,
} from '../extension/lib/duplicates.js';
const tab = (id, url, extra = {}) => ({ tabId: id, url, lastAccessed: id, ...extra });
test('only identical full addresses form duplicate groups', () => {
  const rows = [
    tab(1, 'https://example.com/?q=a#one'),
    tab(2, 'https://example.com/?q=a#one'),
    tab(3, 'https://example.com/?q=b#one'),
    tab(4, 'https://example.com/?q=a#two'),
    tab(5, 'http://example.com/?q=a#one'),
    tab(6, 'chrome://newtab'),
    tab(7, 'chrome://newtab'),
    tab(8, 'https://example.com/?q=a#one', { pendingUrl: 'https://elsewhere.com' }),
  ];
  const groups = duplicateGroups(rows);
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].copies.map((t) => t.tabId),
    [2, 1],
  );
});
test('suggestions keep newest, pinned, playing, and active copies', () => {
  const rows = [
    tab(1, 'https://x.com', { pinned: true }),
    tab(2, 'https://x.com', { audible: true }),
    tab(3, 'https://x.com', { active: true }),
    tab(4, 'https://x.com'),
    tab(5, 'https://x.com'),
    tab(6, 'https://x.com'),
  ];
  assert.deepEqual([...defaultClosures(duplicateGroups(rows), 4)], [5]);
});
test('a partial closing plan names its original keeper', () => {
  const groups = duplicateGroups([
    tab(1, 'https://x.com'),
    tab(2, 'https://x.com'),
    tab(3, 'https://x.com'),
  ]);
  const closing = new Set([1, 2]);
  assert.deepEqual(duplicateClosePlan(groups, closing), [
    { url: 'https://x.com', keepIds: [3], closeIds: [2, 1] },
  ]);
});
test('all-copy plans require an explicit mark for the address, and never adopt new tabs on refresh', () => {
  const url = 'https://example.com/page';
  const tabs = [tab(1, url), tab(2, url, { pinned: true }), tab(3, url)];
  const groups = duplicateGroups(tabs),
    closing = new Set([1, 2, 3]),
    marks = new Map([[2, url]]);
  assert.deepEqual(duplicateClosePlan(groups, closing), []);
  assert.deepEqual(duplicateClosePlan(groups, closing, new Map([[2, url + '#other']])), []);
  assert.deepEqual(duplicateClosePlan(groups, closing, marks), [
    { url, keepIds: [], closeIds: [3, 2, 1], closeAll: true },
  ]);
  assert.deepEqual([...refreshClosures(groups, closing, groups, 99, marks)], [3, 2, 1]);
  const added = duplicateGroups([...tabs, tab(4, url)]);
  const next = refreshClosures(groups, closing, added, 99, marks);
  assert.deepEqual(duplicateClosePlan(added, next, marks), [
    { url, keepIds: [4], closeIds: [3, 2, 1], protectedIds: [2] },
  ]);
});
test('refresh preserves manual choices by address, keeps newly active copies and replaces vanished keepers', () => {
  const a = 'https://alpha.example/',
    b = 'https://beta.example/';
  const previous = duplicateGroups([
    tab(1, a),
    tab(2, a),
    tab(3, a),
    tab(4, a),
    tab(5, b),
    tab(6, b),
    tab(7, b),
  ]);
  const closing = new Set([1, 2, 3, 5, 6]);
  const fresh = duplicateGroups([
    tab(1, a),
    tab(2, a),
    tab(3, a),
    tab(7, a),
    tab(5, b, { active: true }),
    tab(6, b),
  ]);
  // 7 moved from B to A, so it stays open. B's newly active copy is also kept.
  assert.deepEqual([...refreshClosures(previous, closing, fresh, 99)].sort(), [1, 2, 3, 6]);
  const lostKeeper = duplicateGroups([tab(1, a), tab(2, a), tab(3, a)]);
  assert.deepEqual([...refreshClosures(previous, closing, lostKeeper, 99)].sort(), [1, 2]);
  const marks = new Map([[1, a]]);
  const refreshed = refreshClosures(previous, closing, lostKeeper, 99, marks);
  assert.deepEqual(duplicateClosePlan(lostKeeper, refreshed, marks), [
    { url: a, keepIds: [3], closeIds: [2, 1] },
  ]);
});
test('search groups count scoped open tabs only and use protected copies as keepers', () => {
  const url = 'https://site.example/page';
  const rows = [
    tab(1, url, { active: true }),
    tab(2, url, { pinned: true }),
    tab(3, url),
    tab(4, url + '#other'),
    tab(5, url + '#other', { audible: true }),
    tab(6, url + '?q=1'),
    tab(7, url + '?q=1'),
    tab(8, url + '#different'),
    tab(9, url, { pendingUrl: url + '/next' }),
  ].map((row) => ({ ...row, kind: 'tab' }));
  rows.push({ kind: 'history', url }, { kind: 'history', url: url + '#different' });
  assert.deepEqual(
    searchDuplicateGroups(rows, 4).map(({ url, count, keepIds, closeIds }) => ({
      url,
      count,
      keepIds,
      closeIds,
    })),
    [
      { url, count: 3, keepIds: [2, 1], closeIds: [3] },
      { url: url + '?q=1', count: 2, keepIds: [7], closeIds: [6] },
      { url: url + '#other', count: 2, keepIds: [5, 4], closeIds: [] },
    ],
  );
});

test('named duplicate pages disambiguate another matching address with the same title', () => {
  const base = 'https://guide.example/maps';
  const result = (url) => ({ kind: 'tab', title: 'Guide', url });
  const groups = [{ title: 'Guide', url: base }];
  assert.deepEqual([...duplicateAddressHints(groups, [result(base), result(base)])], []);
  const hints = duplicateAddressHints(groups, [result(base), result(base + '#coast')]);
  assert.equal(hints.get(base), '/maps');
  assert.equal(hints.get(base + '#coast'), '#coast');
  const query = base + '?scale=1';
  const sections = duplicateAddressHints(groups, [
    result(query + '#north'),
    result(query + '#south'),
  ]);
  assert.equal(sections.get(query + '#north'), '#north');
  assert.equal(sections.get(query + '#south'), '#south');
  const ports = duplicateAddressHints(groups, [
    result(base),
    result('https://guide.example:8080/maps'),
  ]);
  assert.notEqual(...ports.values());
});
