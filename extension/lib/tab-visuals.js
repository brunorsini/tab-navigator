// Own only the current virtual window. Reuse its tiles when a query or selection
// changes, including pending reads, and release each image as it scrolls away.
export function createTabVisuals(favicon, readThumbnail) {
  const tiles = new Map();
  let timer = 0;
  let activeReads = 0;

  function invalidate(tabId) {
    const entry = tiles.get(tabId);
    if (!entry) return false;
    tiles.delete(tabId);
    if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
    return true;
  }

  function icon(item, enabled) {
    if (!enabled) return favicon(item);
    const eligible = item.kind === 'tab' && /^https?:\/\//i.test(item.url);
    const prior = eligible && tiles.get(item.tabId);
    if (prior && prior.url === item.url) return prior.tile;
    if (prior) invalidate(item.tabId);
    const tile = document.createElement('span');
    tile.className = 'tab-visual';
    tile.setAttribute('aria-hidden', 'true');
    // The same site always gets the same quiet paper tint. No image sampling or
    // network lookup is needed while typing or scrolling through results.
    let tone = 0;
    for (const char of item._host || '') tone = (tone * 31 + char.charCodeAt(0)) >>> 0;
    tile.setAttribute('data-tone', String(tone % 4));
    tile.append(favicon(item, 64));
    if (eligible) tiles.set(item.tabId, { tile, url: item.url, started: false, objectUrl: null });
    return tile;
  }

  async function load(tabId, entry) {
    try {
      const blob = await readThumbnail(tabId, entry.url);
      if (!blob || tiles.get(tabId) !== entry) return;
      const image = document.createElement('img');
      image.className = 'tab-thumbnail';
      image.alt = '';
      image.decoding = 'async';
      image.width = 72;
      image.height = 42;
      image.onload = () => entry.tile.classList.add('has-thumbnail');
      image.onerror = () => image.remove();
      entry.objectUrl = URL.createObjectURL(blob);
      image.src = entry.objectUrl;
      entry.tile.prepend(image);
    } catch {
      // The favicon is already visible if browser storage is unavailable.
    } finally {
      activeReads--;
      loadVisible();
    }
  }

  function loadVisible() {
    for (const [tabId, entry] of tiles) {
      if (activeReads >= 4) break;
      if (entry.started) continue;
      entry.started = true;
      activeReads++;
      void load(tabId, entry);
    }
  }

  function afterRender() {
    for (const [tabId, { tile }] of tiles) {
      if (!tile.isConnected) invalidate(tabId);
    }
    // Defer disk reads until the text results have painted and fast scrolling settles.
    clearTimeout(timer);
    if (Array.from(tiles.values()).some((entry) => !entry.started)) {
      timer = setTimeout(loadVisible, 35);
    }
  }

  function clear() {
    clearTimeout(timer);
    for (const tabId of tiles.keys()) invalidate(tabId);
  }

  return { icon, afterRender, invalidate, clear };
}
