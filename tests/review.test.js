import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import {
  refreshDuplicateGroups,
  defaultClosures,
  duplicateClosePlan,
  refreshClosures,
} from '../extension/lib/duplicates.js';
import { normalize } from '../extension/lib/search.js';
import { recency } from '../extension/lib/recency.js';
import { createUndoBars } from '../extension/lib/undo-bars.js';

// Exercise the real review-page handlers with a small DOM substitute. No user
// browser, tab, permission, or bookmark is touched by these interaction tests.
async function reviewPage({ selection = false, currentWindow = false, allowedIds, pageUrl } = {}) {
  const source = (await readFile(new URL('../extension/review.js', import.meta.url), 'utf8'))
    .replace(/^export /gm, '')
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '');
  const roots = new Map();
  class Element {
    constructor(tag = 'div') {
      this.tag = tag;
      this.children = [];
      this.dataset = {};
      this.attributes = {};
      this.listeners = {};
      this.value = '';
      this.className = '';
      this.disabled = false;
      this.classList = { toggle() {}, add() {} };
    }
    append(...items) {
      for (const item of items.flatMap((item) =>
        item.tag === 'fragment' ? item.children : [item],
      )) {
        item.parent = this;
        this.children.push(item);
      }
    }
    replaceChildren(...items) {
      this.children = [];
      this.append(...items);
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
    addEventListener(name, handler) {
      (this.listeners[name] ||= []).push(handler);
    }
    async click() {
      if (!this.disabled)
        for (const handler of this.listeners.click || []) await handler({ target: this });
    }
    focus() {}
  }
  const walk = (node) => [node, ...node.children.flatMap(walk)];
  const matches = (node, selector) => {
    const parts = selector.trim().split(/\s+/);
    if (parts.length > 1) {
      if (!matches(node, parts.pop())) return false;
      for (let parent = node.parent; parent; parent = parent.parent)
        if (matches(parent, parts.join(' '))) return true;
      return false;
    }
    const tag = selector.match(/^[a-z]+/)?.[0];
    if (tag && tag !== node.tag) return false;
    for (const [, cls] of selector.matchAll(/\.([\w-]+)/g))
      if (!node.className.split(' ').includes(cls)) return false;
    for (const [, name, value] of selector.matchAll(/\[([\w-]+)="([^"]*)"\]/g)) {
      if (
        String(name.startsWith('data-') ? node.dataset[name.slice(5)] : node.attributes[name]) !==
        value
      )
        return false;
    }
    return true;
  };
  const document = {
    createElement: (tag) => new Element(tag),
    createDocumentFragment: () => new Element('fragment'),
    getElementById(id) {
      if (!roots.has(id)) roots.set(id, new Element());
      return roots.get(id);
    },
    querySelectorAll(selector) {
      return [...roots.values()]
        .flatMap(walk)
        .filter((node) => selector.split(',').some((part) => matches(node, part)));
    },
    querySelector(selector) {
      if (selector.startsWith('#')) return this.getElementById(selector.slice(1));
      return this.querySelectorAll(selector)[0];
    },
  };
  document.body = document;
  document.classList = { toggle() {} };
  const tabs = Array.from({ length: 7 }, (_, i) => ({
    tabId: i + 1,
    windowId: 1,
    lastAccessed: i + 1,
    url: i < 4 ? 'https://alpha.example/' : 'https://beta.example/',
    title: i < 4 ? 'Alpha' : 'Beta',
  }));
  const calls = [];
  const windowEvents = {};
  const request = async (type, data = {}) => {
    calls.push(structuredClone({ type, ...data }));
    if (type === 'close-duplicates') {
      const targets = new Set(data.groups.flatMap((group) => group.closeIds));
      const closed = tabs.filter((tab) => targets.has(tab.tabId));
      tabs.splice(0, tabs.length, ...tabs.filter((tab) => !targets.has(tab.tabId)));
      return {
        count: closed.length,
        skipped: 0,
        protected: [],
        lifecycle: {
          loaded: closed.filter((tab) => tab.discarded === false).length,
          unloaded: closed.filter((tab) => tab.discarded === true).length,
        },
      };
    }
    if (type === 'snapshot')
      return {
        tabs: structuredClone(tabs),
        settings: { currentWindow },
        windowId: 1,
        closeReviewVersion: 2,
        undo: [],
      };
    if (type === 'prepare-close')
      return {
        token: 'review-token',
        rows: tabs
          .filter((tab) => data.tabIds.includes(tab.tabId))
          .map((tab) => ({
            ...tab,
            check: {
              status: tab.tabId === 1 ? 'clear' : tab.tabId === 2 ? 'possible' : 'unknown',
              reason: 'Test input check',
            },
          })),
      };
    throw Error(`Unexpected request: ${type}`);
  };
  const mountEmbedded = allowedIds ? 'return mountReview(document.body, mountOptions);' : '';
  const busy = [];
  const mutations = [];
  const panel = await vm.runInNewContext(`(async()=>{${source}\n${mountEmbedded}})()`, {
    mountOptions: {
      getContext: () => ({
        data: {
          tabs: structuredClone(tabs),
          settings: { currentWindow },
          closeReviewVersion: 2,
          undo: [],
        },
        tabs: tabs.filter((t) => allowedIds?.includes(t.tabId)),
        label: 'Watch',
        url: pageUrl,
        sourceId: 99,
        windowId: currentWindow ? 1 : null,
      }),
      onRefresh(result) {
        mutations.push(result.count);
      },
      onBusy(flag) {
        busy.push(flag);
      },
    },
    document,
    request,
    applyTheme() {},
    refreshDuplicateGroups,
    defaultClosures,
    duplicateClosePlan,
    refreshClosures,
    normalize,
    recency,
    createUndoBars,
    renderReviewLayout() {},
    loadStateLabel: () => '',
    mountReviewTotal: () => () => {},
    URL,
    URLSearchParams,
    location: {
      pathname: allowedIds ? '/organize.html' : '/review.html',
      search: selection ? '?selection=fixture' : '?from=99',
    },
    window: {
      scrollTo() {},
      addEventListener(type, fn) {
        windowEvents[type] = fn;
      },
    },
    chrome: {
      runtime: { getURL: (path) => `chrome-extension://test/${path}` },
      storage: { session: { get: async (key) => ({ [key]: { at: Date.now(), ids: [1, 2, 3] } }) } },
    },
  });
  return { document, calls, tabs, busy, mutations, panel, focus: () => windowEvents.focus() };
}

test('group Close immediately applies its choices and preserves choices in other groups', async () => {
  const { document, calls, tabs, focus } = await reviewPage({ currentWindow: true });
  tabs[0].discarded = true;
  tabs[1].discarded = false;
  await focus();
  assert(
    document
      .querySelectorAll('.copy-row[data-tab="1"] .tag')
      .some((tag) => tag.textContent === 'Unloaded'),
  );
  assert.equal(document.getElementById('primary').textContent, 'Close 5 tabs');
  await document.querySelector('button[data-tab="3"][data-choice="keep"]').click();
  await document.querySelector('button[data-tab="5"][data-choice="keep"]').click();
  const closeAlpha = document.querySelector('.group-close');
  assert.equal(closeAlpha.textContent, 'Close 2 copies');
  await closeAlpha.click();
  assert.deepEqual(
    calls.find((call) => call.type === 'close-duplicates'),
    {
      type: 'close-duplicates',
      windowId: 1,
      groups: [{ url: 'https://alpha.example/', keepIds: [4, 3], closeIds: [2, 1] }],
    },
  );
  assert(!calls.some((call) => call.type === 'prepare-close'));
  assert.equal(document.getElementById('heading').textContent, 'Choose what stays.');
  assert.equal(
    document.getElementById('review-notice').textContent,
    'Closed 2 tabs. 1 was loaded and 1 was already unloaded.',
  );
  assert.equal(document.getElementById('primary').textContent, 'Close 1 tab');
  assert.equal(
    document.querySelector('button[data-tab="5"][data-choice="keep"]').attributes['aria-pressed'],
    'true',
  );
});

test('bulk Close applies only to matched groups when a filter is active', async () => {
  const { document, calls, tabs } = await reviewPage();
  const filter = document.getElementById('filter');
  filter.value = 'beta';
  filter.listeners.input[0]();
  await document.getElementById('primary').click();
  assert.deepEqual(
    calls.find((call) => call.type === 'close-duplicates'),
    {
      type: 'close-duplicates',
      windowId: null,
      groups: [{ url: 'https://beta.example/', keepIds: [7], closeIds: [6, 5] }],
    },
  );
  assert.deepEqual(
    tabs.map((tab) => tab.tabId),
    [1, 2, 3, 4, 7],
  );
  assert.equal(
    document.getElementById('empty-heading').textContent,
    'No matching duplicate groups.',
  );
});

test('a standalone tab selection still offers input review and leaves risky copies unchecked', async () => {
  const { document, calls } = await reviewPage({ selection: true });
  assert.deepEqual(calls.find((call) => call.type === 'prepare-close').tabIds, [1, 2, 3]);
  assert.equal(document.getElementById('stat-two').textContent, '3');
  assert.equal(document.getElementById('primary').textContent, 'Close 1 tab');
  for (const id of [2, 3])
    assert.equal(
      document.querySelector(`button[data-tab="${id}"][data-choice="keep"]`).attributes[
        'aria-pressed'
      ],
      'true',
    );
  assert(!calls.some((call) => call.type === 'close-duplicates'));
});

test('returning from a tab refreshes its age and group label without moving rows or resetting choices', async () => {
  const { document, tabs, focus } = await reviewPage();
  await document.querySelector('button[data-tab="3"][data-choice="keep"]').click();
  const order = () => document.querySelectorAll('.copy-row').map((row) => row.dataset.tab);
  const before = order();
  tabs[0].lastAccessed = Date.now();
  await focus();
  assert.deepEqual(order(), before);
  assert.equal(document.querySelector('.copy-row[data-tab="1"] time').textContent, 'Used just now');
  assert.equal(
    document.querySelector('.copy-row[data-tab="1"] .recommended').textContent,
    'Most recent in this group',
  );
  assert.equal(
    document.querySelector('button[data-tab="1"][data-choice="close"]').attributes['aria-pressed'],
    'true',
  );
  assert.equal(
    document.querySelector('button[data-tab="3"][data-choice="keep"]').attributes['aria-pressed'],
    'true',
  );
  await document.getElementById('use-suggestions').click();
  assert.equal(
    document.querySelector('button[data-tab="1"][data-choice="keep"]').attributes['aria-pressed'],
    'true',
  );
});

test('a tab navigating to a different fragment leaves the old duplicate group on return', async () => {
  const { document, tabs, focus } = await reviewPage();
  tabs[0].url += '#another-screen';
  await focus();
  assert.equal(document.querySelector('.copy-row[data-tab="1"]'), undefined);
  assert.equal(document.querySelectorAll('.group-close')[0].textContent, 'Close 2 copies');
});

test('group button counts track Keep choices and disable when nothing is marked to close', async () => {
  const { document, calls } = await reviewPage();
  await document.querySelector('button[data-tab="3"][data-choice="keep"]').click();
  assert.equal(document.querySelectorAll('.group-close')[0].textContent, 'Close 2 copies');
  await document.getElementById('keep-all').click();
  for (const button of document.querySelectorAll('.group-close')) {
    assert.equal(button.textContent, 'Close 0 copies');
    assert.equal(button.disabled, true);
    await button.click();
  }
  assert(!calls.some((call) => call.type === 'prepare-close'));
  await document.getElementById('use-suggestions').click();
  assert.deepEqual(
    document.querySelectorAll('.group-close').map((button) => button.textContent),
    ['Close 3 copies', 'Close 2 copies'],
  );
  assert(document.querySelectorAll('.group-close').every((button) => !button.disabled));
});

test('marking the last keeper changes the filtered close action and explicitly targets every copy', async () => {
  const { document, calls, tabs } = await reviewPage();
  const filter = document.getElementById('filter');
  filter.value = 'beta';
  filter.listeners.input[0]();
  assert.match(
    document.getElementById('filter-scope').textContent,
    /Showing 1 of 2 repeated pages/,
  );
  const primary = document.getElementById('primary');
  assert.equal(primary.dataset.closeAll, 'false');
  await document.querySelector('button[data-tab="7"][data-choice="close"]').click();
  assert.equal(document.querySelector('.group-close').textContent, 'Close all 3 copies');
  assert.equal(primary.dataset.closeAll, 'true');
  assert.equal(primary.textContent, 'Close all 3 copies');
  await primary.click();
  const [group] = calls.find((call) => call.type === 'close-duplicates').groups;
  assert.equal(group.closeAll, true);
  assert.deepEqual(group.keepIds, []);
  assert.deepEqual(
    tabs.map((tab) => tab.tabId),
    [1, 2, 3, 4],
  );
});

test('the organizer keeps duplicate review inside the chosen slice and exact address across refresh and close-all', async () => {
  const { document, calls, tabs, panel, busy, mutations } = await reviewPage({
    allowedIds: [1, 2, 5, 6, 7],
    pageUrl: 'https://alpha.example/',
    currentWindow: true,
  });
  assert.equal(document.getElementById('heading').textContent, 'Alpha');
  assert.equal(document.getElementById('intro').textContent, '2 copies in Watch · 2 elsewhere');
  assert.equal(document.getElementById('duplicates-tools').hidden, true);
  assert.equal(document.getElementById('review-stats').hidden, true);
  tabs[1].title = 'alpha.example';
  panel.refresh();
  assert.equal(document.getElementById('heading').textContent, 'Alpha');
  assert.equal(document.getElementById('stat-one').textContent, '1');
  assert.equal(document.getElementById('stat-two').textContent, '1');
  assert.equal(document.getElementById('stat-two-label').textContent, 'duplicated tab');
  await document.querySelector('button[data-tab="2"][data-choice="close"]').click();
  panel.refresh();
  assert.equal(document.getElementById('primary').textContent, 'Close all 2 copies');
  await document.getElementById('primary').click();
  assert.deepEqual(
    tabs.map((t) => t.tabId),
    [3, 4, 5, 6, 7],
  );
  assert.equal(document.getElementById('stat-one').textContent, '0');
  assert.deepEqual(
    calls.map((call) => call.type),
    ['close-duplicates'],
  );
  assert.equal(calls[0].windowId, 1);
  assert.equal(document.getElementById('heading').textContent, 'Alpha');
  assert.equal(document.getElementById('intro').textContent, '0 copies in Watch · 2 elsewhere');
  assert.equal(
    document.getElementById('empty-heading').textContent,
    'No copies left in this selection.',
  );
  assert.deepEqual(busy, [true, false]);
  assert.deepEqual(mutations, [2]);
});
