import {
  beginThumbnailSession,
  endThumbnailSession,
  putTabThumbnail,
  removeTabThumbnails,
} from './tab-thumbnail-store.js';

export const CAPTURE_ORIGINS = ['<all_urls>'];

export function normalizeExcludedSites(sites) {
  if (!Array.isArray(sites) || sites.length > 500)
    throw Error('Enter up to 500 websites to exclude.');
  const hosts = new Set();
  for (const entry of sites) {
    const value = String(entry).trim();
    if (!value) continue;
    try {
      const url = new URL(value.includes('://') ? value : 'https://' + value);
      if (
        !/^https?:$/.test(url.protocol) ||
        url.username ||
        url.password ||
        url.hostname.includes('*') ||
        !url.hostname.replace(/\.+$/, '')
      )
        throw Error();
      hosts.add(url.hostname.replace(/\.$/, ''));
    } catch {
      throw Error('Enter a website such as example.com or an https:// address.');
    }
  }
  return [...hosts];
}
function excluded(url, sites) {
  if (!sites.length) return false;
  const host = new URL(url).hostname.replace(/\.$/, '');
  return sites.some((site) => host === site || host.endsWith('.' + site));
}
async function shrinkScreenshot(dataUrl) {
  // Decode directly from Chrome's returned data. The capture never becomes a
  // DOM image or a full-size file, even temporarily.
  const encoded = dataUrl.slice(dataUrl.indexOf(',') + 1);
  let bytes;
  if (typeof Uint8Array.fromBase64 === 'function') bytes = Uint8Array.fromBase64(encoded);
  else {
    const decoded = atob(encoded);
    bytes = new Uint8Array(decoded.length);
    for (let index = 0; index < decoded.length; index++) bytes[index] = decoded.charCodeAt(index);
  }
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }), {
    resizeWidth: 160,
    resizeQuality: 'medium',
  });
  try {
    const canvas = new OffscreenCanvas(160, 90);
    const ctx = canvas.getContext('2d', { alpha: false });
    // Fill the preview with the page itself. Keep the top of tall viewports
    // (typically the page heading), and the horizontal center of wide ones.
    const ratio = canvas.width / canvas.height;
    const width = Math.min(bitmap.width, bitmap.height * ratio);
    const height = width / ratio;
    ctx.drawImage(
      bitmap,
      (bitmap.width - width) / 2,
      0,
      width,
      height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return await canvas.convertToBlob({ type: 'image/webp', quality: 0.72 });
  } finally {
    bitmap.close();
  }
}

export function thumbnailCapture(
  api,
  {
    begin = beginThumbnailSession,
    end = endThumbnailSession,
    put = putTabThumbnail,
    remove = removeTabThumbnails,
    shrink = shrinkScreenshot,
    dwell = 1200,
    cooldown = 60_000,
  } = {},
) {
  let session,
    timer,
    focusId,
    capturing,
    generation = 0,
    working = false,
    retry = false;
  let excludedSites = [];
  const captured = new Map();
  const notify = (type, tabId) => api.runtime.sendMessage({ type, tabId }).catch(() => {});
  function cancel() {
    generation++;
    clearTimeout(timer);
    retry = false;
  }
  function schedule() {
    cancel();
    if (session && focusId !== api.windows.WINDOW_ID_NONE) {
      const visit = generation;
      timer = setTimeout(() => attempt(visit), dwell);
    }
  }
  async function foreground() {
    const win = await api.windows.getLastFocused();
    if (!win.focused || win.incognito || win.type !== 'normal') return;
    const [tab] = await api.tabs.query({ windowId: win.id, active: true });
    if (
      tab?.active &&
      !tab.incognito &&
      !tab.discarded &&
      !tab.frozen &&
      tab.status === 'complete' &&
      !tab.pendingUrl &&
      /^https?:\/\//i.test(tab.url || '') &&
      !excluded(tab.url, excludedSites)
    )
      return tab;
  }
  async function attempt(visit) {
    if (!session || visit !== generation) return;
    if (working) {
      retry = true;
      return;
    }
    working = true;
    const stillCurrent = () => Boolean(session) && visit === generation;
    try {
      const tab = await foreground();
      if (!tab || !stillCurrent()) return;
      capturing = { tabId: tab.id, visit };
      const prior = captured.get(tab.id);
      if (prior?.url === tab.url && Date.now() - prior.at < cooldown) return;
      const full = await api.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 65 });
      if (!stillCurrent()) return;
      const image = await shrink(full);
      if (!stillCurrent()) return;
      // captureVisibleTab targets a window, not a tab ID. Discard an image if
      // the tab/window changed while Chrome was reading back the viewport.
      const current = await foreground();
      if (!stillCurrent() || current?.id !== tab.id || current.url !== tab.url) return;
      if (await put(session, tab, image, stillCurrent)) {
        captured.set(tab.id, { url: tab.url, at: Date.now() });
        void notify('tab-thumbnail-changed', tab.id);
      }
    } catch {
      // Restricted pages, disappearing windows and storage pressure fall back to the favicon.
    } finally {
      capturing = null;
      working = false;
      if (retry) {
        retry = false;
        void attempt(generation);
      }
    }
  }
  async function configure(prefs, captureCurrent = true) {
    if (!prefs.tabPreviews) {
      if (session) await clear(false);
      return;
    }
    const next = prefs.previewExcludedSites || [];
    const added = next.filter((site) => !excludedSites.includes(site));
    excludedSites = next;
    if (!session) {
      session = await begin();
      const win = await api.windows.getLastFocused();
      focusId = win.focused ? win.id : api.windows.WINDOW_ID_NONE;
      if (captureCurrent) schedule();
    } else if (added.length) {
      cancel();
      const tabs = await api.tabs.query({});
      const ids = tabs
        .filter((tab) => /^https?:\/\//i.test(tab.url || '') && excluded(tab.url, added))
        .map((tab) => tab.id);
      for (const id of ids) captured.delete(id);
      await remove(ids);
      void notify('tab-thumbnails-cleared');
      schedule();
    }
  }
  async function clear(keepEnabled) {
    cancel();
    session = null;
    captured.clear();
    await end();
    if (keepEnabled) session = await begin();
    void notify('tab-thumbnails-cleared');
  }
  function forget(ids) {
    if (!session) return;
    if (capturing?.visit === generation && ids.includes(capturing.tabId)) cancel();
    for (const id of ids) captured.delete(id);
    return remove(ids).catch(() => {});
  }
  return {
    configure,
    clear,
    forget,
    get enabled() {
      return Boolean(session);
    },
    activation(windowId) {
      if (session && (focusId == null || focusId === windowId)) schedule();
    },
    focus(windowId) {
      focusId = windowId;
      if (session) schedule();
    },
    updated(id, change, tab) {
      if (!session) return;
      const navigating = Boolean(change.url || change.status === 'loading');
      if (navigating) void forget([id]);
      if ((navigating || change.status === 'complete') && tab?.active)
        this.activation(tab.windowId);
    },
  };
}
