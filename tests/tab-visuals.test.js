import test from 'node:test';
import assert from 'node:assert/strict';
import { createTabVisuals } from '../extension/lib/tab-visuals.js';

test('thumbnail reads follow the virtual window and release images when rows leave it', async (t) => {
  const originalDocument = globalThis.document;
  const element = () => ({
    children: [],
    isConnected: true,
    setAttribute() {},
    append(child) {
      this.children.push(child);
    },
    prepend(child) {
      this.children.unshift(child);
    },
  });
  globalThis.document = { createElement: element };
  t.after(() => {
    if (originalDocument) globalThis.document = originalDocument;
    else delete globalThis.document;
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const create = t.mock.method(URL, 'createObjectURL', () => 'blob:test');
  const revoke = t.mock.method(URL, 'revokeObjectURL', () => {});
  const pending = new Map();
  const visuals = createTabVisuals(
    element,
    (id) => new Promise((resolve) => pending.set(id, resolve)),
  );
  const tab = (id) => ({ kind: 'tab', tabId: id, url: `https://example.com/${id}` });
  visuals.icon(tab(20), false);
  visuals.icon({ ...tab(21), url: 'chrome://settings' }, true);
  visuals.icon({ ...tab(22), kind: 'history' }, true);
  const tiles = Array.from({ length: 6 }, (_, i) => visuals.icon(tab(i), true));
  assert.equal(tiles[0], visuals.icon(tab(0), true), 're-render reuses the same favicon tile');
  visuals.afterRender();
  assert.equal(pending.size, 0, 'text and favicons render before any storage reads');
  t.mock.timers.tick(40);
  assert.deepEqual([...pending.keys()], [0, 1, 2, 3], 'read concurrency is bounded');

  tiles[1].isConnected = false;
  tiles[4].isConnected = false;
  visuals.afterRender();
  pending.get(0)(new Blob(['preview']));
  pending.get(1)(new Blob(['stale']));
  await new Promise(setImmediate);
  assert.equal(create.mock.callCount(), 1, 'stale read allocates no image');
  assert.equal(tiles[0].children[0].className, 'tab-thumbnail');
  assert.equal(tiles[0].children.length, 2, 'the favicon stays on the tile');
  assert.deepEqual([...pending.keys()], [0, 1, 2, 3, 5], 'scrolled-away queued tiles are skipped');
  assert.equal(visuals.icon(tab(0), true), tiles[0]);
  assert.notEqual(visuals.icon({ ...tab(0), url: 'https://example.com/new' }, true), tiles[0]);
  assert.equal(revoke.mock.callCount(), 1, 'navigation releases the old pixels');
  visuals.clear();
});
