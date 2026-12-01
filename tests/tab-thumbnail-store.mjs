// Chromium exercises the real binary IndexedDB, Web Crypto and storage.session APIs.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const extension = resolve(import.meta.dirname, '../extension');
const profile = await mkdtemp(join(tmpdir(), 'tab-thumbnail-store-'));
let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const tab = await context.newPage();
  await tab.goto(base + '/popup.html');
  const outcome = await tab.evaluate(async () => {
    const store = await import('./lib/tab-thumbnail-store.js');
    const session = await store.beginThumbnailSession();
    const url = 'https://example.org/private-page';
    const image = new Blob(['SYNTHETIC PREVIEW BYTES']);
    const put = (id, blob = image) => store.putTabThumbnail(session, { id, url }, blob, () => true);
    await put(1);
    const matching = await (await store.getTabThumbnail(1, url)).text();
    const differentAnchor = await store.getTabThumbnail(1, url + '#elsewhere');
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('tab-navigator-thumbnails', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const read = (name, key) =>
      new Promise((resolve, reject) => {
        const req = db.transaction(name).objectStore(name).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const row = await read('images', 1);
    const storedPlaintext =
      JSON.stringify(row).includes(url) || new TextDecoder().decode(row.cipher).includes(matching);

    // Three large synthetic payloads cross the real limit without opening thousands of tabs.
    const large = new Blob([new Uint8Array(9 * 1024 * 1024)]);
    await put(2, large);
    await put(3, large);
    await put(4, large);
    const evicted = !(await read('images', 1)) && !(await read('images', 2));
    const { bytes } = await read('meta', 'state');
    await put(3);
    await store.removeTabThumbnails([4, 4, 4000]);
    const afterRemove = (await read('meta', 'state')).bytes;
    await chrome.storage.session.remove('tabThumbnailSession');
    db.close();
    return {
      matching,
      differentAnchor: !!differentAnchor,
      storedPlaintext,
      evicted,
      bytes,
      afterRemove,
      imageSize: image.size,
      oldId: session.id,
    };
  });
  assert.equal(outcome.matching, 'SYNTHETIC PREVIEW BYTES');
  assert.equal(outcome.differentAnchor, false);
  assert.equal(outcome.storedPlaintext, false);
  assert(outcome.evicted);
  assert.equal(outcome.bytes, 2 * (9 * 1024 * 1024 + 16));
  assert.equal(outcome.afterRemove, outcome.imageSize + 16);
  await tab.reload();
  const rotation = await tab.evaluate(async () => {
    const store = await import('./lib/tab-thumbnail-store.js');
    const url = 'https://example.org/private-page';
    const before = await store.getTabThumbnail(3, url);
    const fresh = await store.beginThumbnailSession();
    const after = await store.getTabThumbnail(3, url);
    await store.endThumbnailSession();
    return { before: !!before, after: !!after, newId: fresh.id };
  });
  assert.equal(rotation.before, false);
  assert.equal(rotation.after, false);
  assert.notEqual(rotation.newId, outcome.oldId);
  console.log(
    '✓ Thumbnail reads require the exact URL and current session key. Binary eviction, replacement and deletion respect the byte budget.',
  );
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
