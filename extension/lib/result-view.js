import { getDomain } from '../vendor/tldts.js';
import { normalize, wholePhrase } from './search.js';

export const ROW_HEIGHT = 62;
export const HEADING_HEIGHT = 26;
// Leave space for the current page and seven recent destinations in Chrome's
// 600px toolbar popup. Search rows also need room for the optional excerpt.
const ORIGIN_HEIGHT = 64;
const DESTINATION_HEIGHT = 48;

export function domainOf(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'file:') return 'Local files';
    if (!/^https?:$/.test(url.protocol))
      return url.protocol === 'chrome:' ? 'Chrome' : url.protocol.slice(0, -1);
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    // Public + private suffixes keep com.br together without merging unrelated
    // tenants on github.io, appspot.com, etc. The bundled list needs no network.
    return getDomain(host, { allowPrivateDomains: true }) || host;
  } catch {
    return 'Other pages';
  }
}

export function groupResults(ranked, query, enabled) {
  if (!enabled || !query.trim()) return ranked;
  const phrase = normalize(query).replace(/^"(.+)"$/, '$1');
  const exact = [],
    groups = new Map();
  for (const item of ranked) {
    if (item.match.tier === 4) {
      exact.push({ ...item, section: { key: 'exact', label: 'Exact matches' } });
      continue;
    }
    const domain = domainOf(item.url);
    if (!groups.has(domain)) groups.set(domain, { domain, items: [], tier: 0, recent: 0 });
    const group = groups.get(domain);
    group.items.push({ ...item, section: { key: `domain:${domain}`, label: domain } });
    group.tier = Math.max(group.tier, item.match.tier);
    group.recent = Math.max(group.recent, item.lastAccessed || 0);
  }
  const ordered = [...groups.values()].sort(
    (a, b) =>
      Number(wholePhrase(normalize(b.domain), phrase)) -
        Number(wholePhrase(normalize(a.domain), phrase)) ||
      b.tier - a.tier ||
      b.recent - a.recent ||
      a.domain.localeCompare(b.domain),
  );
  return [...exact, ...ordered.flatMap((group) => group.items)];
}

// Preserve the order of existing rows within each section. Delayed history or
// bookmark matches join their section so there is just one disclosure per group.
export function stabilizeResults(previous, incoming, held) {
  if (!held) return incoming;
  const pending = new Map(incoming.map((item) => [item.id, item]));
  const result = [];
  for (const old of previous) {
    const fresh = pending.get(old.id);
    if (fresh) {
      result.push({ ...fresh, section: fresh.section && (old.section ?? fresh.section) });
      pending.delete(old.id);
    }
  }
  if (!pending.size) return result;
  const all = result.concat([...pending.values()]);
  if (!incoming[0]?.section) return all;
  const sections = new Map();
  for (const item of all) {
    const key = item.section.key;
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key).push(item);
  }
  return [...sections.values()].flat();
}

export function selectedAfterUpdate(results, previousId, previousIndex) {
  const found = results.findIndex((item) => item.id === previousId);
  return found === -1 ? Math.max(0, Math.min(previousIndex, results.length - 1)) : found;
}

// Layout contains both headings and rows, while keyboard indexes contain only
// results. Fixed heights keep thousands of matches cheap to scroll.
export function resultLayout(results, { recent = false, currentId, collapsed } = {}) {
  const entries = [],
    rows = [],
    items = [];
  // Keep recent rows at the same density if Chrome activates a tab farther
  // down the frozen list while the user is scrolling.
  const hasOrigin = recent && results[0]?.kind === 'tab' && results[0].tabId === currentId;
  const standardHeight = recent ? DESTINATION_HEIGHT : ROW_HEIGHT;
  let height = 0;
  for (let i = 0; i < results.length; i++) {
    const scrollTop = height;
    const section = results[i].section;
    if (hasOrigin && i === 1) {
      entries.push({ type: 'destinations', top: height, height: HEADING_HEIGHT });
      height += HEADING_HEIGHT;
    } else if (section && (i === 0 || section.key !== results[i - 1].section?.key)) {
      let count = 1;
      while (i + count < results.length && results[i + count].section?.key === section.key) count++;
      const expanded = !collapsed?.has(section.key);
      entries.push({
        type: 'heading',
        key: section.key,
        label: section.label,
        count,
        expanded,
        firstRow: rows.length,
        top: height,
        height: HEADING_HEIGHT,
      });
      height += HEADING_HEIGHT;
      if (!expanded) {
        i += count - 1;
        continue;
      }
    }
    const rowHeight = hasOrigin && i === 0 ? ORIGIN_HEIGHT : standardHeight;
    const row = { type: 'result', index: rows.length, top: height, height: rowHeight, scrollTop };
    items.push(results[i]);
    rows.push(row);
    entries.push(row);
    height += rowHeight;
  }
  return { entries, rows, items, height, hasOrigin };
}

export function visibleRange(layout, scrollTop, viewport) {
  const { entries } = layout;
  const at = (position) => {
    let low = 0,
      high = entries.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (entries[mid].top + entries[mid].height <= position) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  return {
    start: Math.max(0, at(scrollTop) - 3),
    end: Math.min(entries.length, at(scrollTop + viewport) + 4),
  };
}
