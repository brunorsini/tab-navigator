import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeExcludedSites,
  thumbnailCapture,
} from '../extension/lib/tab-thumbnail-capture.js';

const settle = () => new Promise(setImmediate);
function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = { focused: true, calls: [], stored: [], removed: [], notified: [] };
  const tabs = [1, 2, 3].map((id) => ({
    id,
    windowId: 1,
    active: id === 1,
    status: 'complete',
    url: 'https://example.org/' + id,
  }));
  browser.capture = async () => 'capture';
  const api = {
    tabs: {
      query: async (q) => (q.active ? tabs.filter((tab) => tab.active) : tabs),
      captureVisibleTab: async (id) => {
        browser.calls.push(id);
        return browser.capture();
      },
    },
    windows: {
      WINDOW_ID_NONE: -1,
      getLastFocused: async () => ({ id: 1, type: 'normal', focused: browser.focused }),
    },
    runtime: { sendMessage: async (message) => browser.notified.push(message) },
  };
  const policy = thumbnailCapture(api, {
    begin: async () => ({}),
    end: async () => {},
    remove: async (ids) => browser.removed.push(...ids),
    shrink: async () => new Blob(['small']),
    put: async (_session, tab, _image, valid) => {
      if (!valid()) return false;
      browser.stored.push(tab.id);
      return true;
    },
    dwell: 1000,
  });
  const tick = async (ms) => {
    t.mock.timers.tick(ms);
    await settle();
  };
  function visit(tab) {
    tabs.forEach((other) => {
      other.active = other === tab;
    });
    policy.activation(tab.windowId);
  }
  return { browser, tabs, policy, visit, tick };
}
test('previews default off, debounce rapid visits and reuse a recently captured image', async (t) => {
  const { browser, tabs, policy, visit, tick } = fixture(t);
  await policy.configure({ tabPreviews: false });
  visit(tabs[1]);
  await tick(5000);
  assert.deepEqual(browser.calls, []);
  await policy.configure({ tabPreviews: true });
  await tick(500);
  visit(tabs[0]);
  await tick(500);
  visit(tabs[2]);
  await tick(999);
  assert.deepEqual(browser.calls, []);
  await tick(1);
  assert.deepEqual(browser.stored, [3]);
  visit(tabs[2]);
  await tick(1000);
  assert.equal(browser.calls.length, 1);
  policy.updated(tabs[2].id, { url: (tabs[2].url += '#another') }, tabs[2]);
  await tick(1000);
  assert.deepEqual(browser.removed, [3]);
  assert.deepEqual(browser.stored, [3, 3]);
});
test('a tab change during compositor readback drops the old image even when the user returns', async (t) => {
  const { browser, tabs, policy, visit, tick } = fixture(t);
  let release;
  browser.capture = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  await policy.configure({ tabPreviews: true });
  await tick(1000);
  visit(tabs[1]);
  visit(tabs[0]);
  release('capture');
  await settle();
  assert.deepEqual(browser.stored, []);
  browser.capture = async () => 'latest';
  await tick(1000);
  assert.deepEqual(browser.stored, [1]);
});
test('skips unfocused, loading, discarded, private, restricted and excluded pages', async (t) => {
  const { browser, tabs, policy, visit, tick } = fixture(t);
  await policy.configure({ tabPreviews: true, previewExcludedSites: ['example.org'] });
  await tick(1000);
  tabs[0].url = 'https://mail.example.org/message';
  visit(tabs[0]);
  await tick(1000);
  tabs[0].url = 'chrome://extensions/';
  visit(tabs[0]);
  await tick(1000);
  tabs[0].url = 'https://example.com/';
  for (const flags of [
    { incognito: true },
    { discarded: true },
    { status: 'loading' },
    { pendingUrl: 'https://example.com/elsewhere' },
  ]) {
    const original = { ...tabs[0] };
    Object.assign(tabs[0], flags);
    visit(tabs[0]);
    await tick(1000);
    tabs[0] = original;
  }
  browser.focused = false;
  policy.focus(-1);
  await tick(1000);
  assert.deepEqual(browser.calls, []);
  browser.focused = true;
  policy.focus(1);
  await tick(1000);
  assert.deepEqual(browser.stored, [1]);
  await policy.configure({ tabPreviews: true, previewExcludedSites: ['example.com'] });
  assert.deepEqual(browser.removed, [1]);
  await tick(1000);
  assert.equal(browser.calls.length, 1);
  await policy.clear(false);
  visit(tabs[2]);
  await tick(1000);
  assert.equal(browser.calls.length, 1);
});
test('site exclusions support pasted addresses and suffixes at DNS boundaries', () => {
  assert.deepEqual(
    normalizeExcludedSites(['EXAMPLE.org.', 'https://example.org/path', 'http://localhost:8080/']),
    ['example.org', 'localhost'],
  );
  for (const site of [
    'https://user:pass@example.org',
    '*.example.org',
    'ftp://files.example.org',
    'two words',
  ])
    assert.throws(() => normalizeExcludedSites([site]));
});

test('resuming a worker opens its cache without capturing until a visit', async (t) => {
  const { browser, tabs, policy, visit, tick } = fixture(t);
  await policy.configure({ tabPreviews: true }, false);
  await tick(10_000);
  assert.deepEqual(browser.calls, []);
  visit(tabs[1]);
  await tick(1000);
  assert.deepEqual(browser.stored, [2]);
});
