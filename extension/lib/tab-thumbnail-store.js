// IndexedDB holds only bounded ciphertext. Chrome drops the decryption key when
// the browser session ends or the extension reloads, including after a crash.
const DATABASE = 'tab-navigator-thumbnails';
const SESSION = 'tabThumbnailSession';
const BUDGET = 24 * 1024 * 1024;
let connection;
const result = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
function database() {
  if (!connection) {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('images', { keyPath: 'id' }).createIndex('oldest', 'captured');
      db.createObjectStore('meta');
    };
    connection = result(request).catch((error) => {
      connection = null;
      throw error;
    });
  }
  return connection;
}
async function transaction(mode, work) {
  const tx = (await database()).transaction(['images', 'meta'], mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || Error('Thumbnail cache transaction aborted.'));
  });
  const [value] = await Promise.all([work(tx.objectStore('images'), tx.objectStore('meta')), done]);
  return value;
}
const cipherKey = (bytes) =>
  crypto.subtle.importKey('raw', Uint8Array.from(bytes), 'AES-GCM', false, ['encrypt', 'decrypt']);
const cipherParams = (iv, tabId, url) => ({
  name: 'AES-GCM',
  iv,
  additionalData: new TextEncoder().encode(tabId + '\n' + url),
});
let readerSession;
async function sessionForReading() {
  if (!readerSession) {
    readerSession = chrome.storage.session.get(SESSION).then(async (saved) => {
      const token = saved[SESSION];
      return token && { id: token.id, key: await cipherKey(token.bytes) };
    });
  }
  return readerSession;
}
if (typeof document !== 'undefined') {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && SESSION in changes) readerSession = null;
  });
}
export async function getTabThumbnail(tabId, url) {
  try {
    const session = await sessionForReading();
    if (!session) return null;
    const row = await transaction('readonly', (images) => result(images.get(tabId)));
    if (row?.session !== session.id) return null;
    const bytes = await crypto.subtle.decrypt(
      cipherParams(row.iv, tabId, url),
      session.key,
      row.cipher,
    );
    return new Blob([bytes], { type: 'image/webp' });
  } catch {
    // A navigation, a cleared session or unavailable storage all use the favicon.
    return null;
  }
}
// Only the background worker mutates the cache and provisions keys.
export async function beginThumbnailSession() {
  const saved = await chrome.storage.session.get(SESSION);
  const token = saved[SESSION] || {
    id: crypto.randomUUID(),
    bytes: Array.from(crypto.getRandomValues(new Uint8Array(32))),
  };
  await transaction('readwrite', async (images, meta) => {
    const state = await result(meta.get('state'));
    if (state?.session === token.id) return;
    images.clear();
    meta.put({ session: token.id, bytes: 0 }, 'state');
  });
  if (!saved[SESSION]) await chrome.storage.session.set({ [SESSION]: token });
  return { id: token.id, key: await cipherKey(token.bytes) };
}
export async function endThumbnailSession() {
  await chrome.storage.session.remove(SESSION);
  // Avoid allocating a database for users who have never turned previews on.
  if (!connection && !(await indexedDB.databases()).some((db) => db.name === DATABASE)) return;
  await transaction('readwrite', (images, meta) => {
    images.clear();
    meta.clear();
  });
}
export async function removeTabThumbnails(ids) {
  if (!ids.length) return;
  await transaction('readwrite', async (images, meta) => {
    const state = await result(meta.get('state'));
    if (!state) return;
    for (const id of new Set(ids)) {
      const row = await result(images.get(id));
      if (!row) continue;
      state.bytes -= row.cipher.byteLength;
      images.delete(row.id);
    }
    meta.put(state, 'state');
  });
}
export async function putTabThumbnail(session, tab, image, stillCurrent) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    cipherParams(iv, tab.id, tab.url),
    session.key,
    await image.arrayBuffer(),
  );
  if (!stillCurrent() || cipher.byteLength > BUDGET) return false;
  return transaction('readwrite', async (images, meta) => {
    const state = await result(meta.get('state'));
    if (!stillCurrent() || state?.session !== session.id) return false;
    const previous = await result(images.get(tab.id));
    state.bytes += cipher.byteLength - (previous?.cipher.byteLength || 0);
    images.put({ id: tab.id, session: session.id, captured: Date.now(), iv, cipher });
    if (state.bytes > BUDGET) {
      await new Promise((resolve, reject) => {
        const request = images.index('oldest').openCursor();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor || state.bytes <= BUDGET) return resolve();
          state.bytes -= cursor.value.cipher.byteLength;
          cursor.delete();
          cursor.continue();
        };
      });
    }
    meta.put(state, 'state');
    return true;
  });
}
