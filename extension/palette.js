import {
  prepare,
  rank,
  combine,
  displayUrl,
  excerpt,
  bookmarkPages,
  preferMatchingOpenTabs,
} from './lib/search.js';
import { highlightRanges } from './lib/highlight.js';
import { recency } from './lib/recency.js';
import { splitAvailability } from './lib/split-view.js';
import { createUndoBars } from './lib/undo-bars.js';
import { duplicateGroups } from './lib/duplicates.js';
import { createSearchDuplicates } from './lib/search-duplicates.js';
import { createTabVisuals } from './lib/tab-visuals.js';
import { getTabThumbnail } from './lib/tab-thumbnail-store.js';
import { request, applyTheme, shortcutLabel, cycleShortcutHint } from './lib/client.js';
import {
  createBookmarkDraft,
  discardBookmarkDraft,
  pendingBookmarkDraft,
} from './lib/bookmark-draft.js';
import { palettePort } from './lib/palette-port.js';
import { showStoreVersion } from './lib/store-version.js';
import {
  HEADING_HEIGHT,
  groupResults,
  stabilizeResults,
  selectedAfterUpdate,
  resultLayout,
  visibleRange,
} from './lib/result-view.js';
const $ = (id) => document.getElementById(id);
const versionLink = $('popup-version');
showStoreVersion(versionLink).catch(() => {});
const input = $('search');
const tabVisuals = createTabVisuals(siteIcon, getTabThumbnail);
$('results').style.setProperty('--result-heading-height', `${HEADING_HEIGHT}px`);
const uiBuild = new URL(import.meta.url).searchParams.get('ui');
const isMac = /Mac/.test(navigator.platform);
const selectionKey = isMac ? '⌘ ↵' : 'Ctrl ↵';
$('selection-shortcut').textContent = selectionKey;
const bulkShortcuts = new Map([
  ['x', $('close-tabs')],
  ['g', $('group-tabs')],
  ['b', $('bookmark-tabs')],
  ['s', $('split-tabs')],
]);
for (const [key, button] of bulkShortcuts) {
  const letter = key.toUpperCase();
  button.querySelector('.bulk-shortcut').textContent = isMac ? `⌃⌘${letter}` : `Alt+${letter}`;
  button.setAttribute('aria-keyshortcuts', isMac ? `Control+Meta+${letter}` : `Alt+${letter}`);
  button.title = isMac ? `Control + Command + ${letter}` : `Alt + ${letter}`;
}
// Each opening starts with the user's main job: finding an open tab.
const sources = { tabs: true, history: false, bookmarks: false };
let data,
  tabs = [],
  history = [],
  bookmarks = [],
  results = [],
  selected = 0,
  selectionMoved = false,
  searchVersion = 0,
  timer,
  refreshTimer,
  opening = false;
let groupByDomain = true,
  orderHeld = false,
  refreshVersion = 0,
  layout = resultLayout([]);
const collapsedSections = new Set();
let windowScopeVersion = 0;
let appliedFocusToken, followedTabId;
const node = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
};
function notice(message) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}
function reloadNotice() {
  const link = node('a', 'notice-link', 'Chrome’s Extensions page');
  link.href = `chrome://extensions/?id=${chrome.runtime.id}`;
  link.addEventListener('click', async (event) => {
    event.preventDefault();
    try {
      // Open directly: an old worker must not block its own recovery link.
      await chrome.tabs.create({ url: link.href });
      window.close();
    } catch {
      notice('Could not open Extensions. Open chrome://extensions to reload Tab Navigator.');
    }
  });
  link.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') event.stopPropagation();
  });
  $('notice').replaceChildren(
    document.createTextNode('Reload Tab Navigator in '),
    link,
    document.createTextNode(' to finish this update.'),
  );
  $('notice').hidden = false;
}
function siteIcon(item, pixelSize = 32) {
  const host = displayUrl(item.url).split('/')[0];
  const icon = node('span', `site-icon${item.kind === 'history' ? ' history-icon' : ''}`);
  icon.setAttribute('aria-hidden', 'true');
  const fallback = node(
    'span',
    'icon-fallback',
    item.kind === 'history' ? '↶' : (host || item.title || '?')[0].toUpperCase(),
  );
  icon.append(fallback);
  if (!/^(https?|file|chrome):\/\//.test(item.url)) return icon;
  // Chrome serves this from its local favicon database. Never load a site's
  // favIconUrl directly: reopening search must not contact all those websites.
  const url = new URL(chrome.runtime.getURL('/_favicon/'));
  url.searchParams.set('pageUrl', item.url);
  url.searchParams.set('size', String(pixelSize));
  const img = node('img', 'favicon');
  img.alt = '';
  img.width = 18;
  img.height = 18;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.addEventListener(
    'load',
    () => {
      fallback.hidden = true;
      img.classList.add('loaded');
      icon.classList.add('has-favicon');
    },
    { once: true },
  );
  img.addEventListener(
    'error',
    () => {
      img.remove();
      fallback.hidden = false;
      icon.classList.remove('has-favicon');
    },
    { once: true },
  );
  img.src = url.href;
  icon.append(img);
  return icon;
}
function highlight(text, query) {
  const frag = document.createDocumentFragment();
  const ranges = highlightRanges(text, query);
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start < cursor) continue;
    frag.append(
      document.createTextNode(text.slice(cursor, start)),
      node('mark', '', text.slice(start, end)),
    );
    cursor = end;
  }
  frag.append(document.createTextNode(text.slice(cursor)));
  return frag;
}
function syncFilters() {
  $('results').classList.toggle(
    'mixed-sources',
    sources.tabs && (sources.history || sources.bookmarks),
  );
  for (const key of Object.keys(sources))
    $(`${key}-filter`).setAttribute('aria-pressed', String(sources[key]));
  $('window-filter').setAttribute('aria-pressed', String(data.settings.currentWindow));
  $('window-filter').firstChild.textContent = data.settings.currentWindow
    ? 'This window '
    : 'All windows ';
  $('tab-count').textContent = tabs.filter(
    (tab) => !data.settings.currentWindow || tab.windowId === data.windowId,
  ).length;
  $('domain-filter').setAttribute('aria-pressed', String(groupByDomain));
  $('domain-filter').hidden = Boolean(preview) || !input.value.trim();
  if ($('domain-filter').hidden && document.activeElement === $('domain-filter')) input.focus();
}
async function syncWindowScope() {
  const version = ++windowScopeVersion;
  try {
    // Count browser windows, not DevTools, app windows, or inaccessible private windows.
    const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
    if (version !== windowScopeVersion) return;
    const button = $('window-filter');
    button.hidden = windows.filter((window) => !window.incognito).length <= 1;
    if (button.hidden && document.activeElement === button) input.focus();
  } catch {
    /* Keep the last known visibility if Chrome is temporarily unavailable. */
  }
}
let preview = null,
  renderedStart = -1,
  busy = false,
  action = null,
  actionIds = [];
const undoBars = createUndoBars($('undo-bars'), { restore: restoreBatch });
const searchDuplicates = createSearchDuplicates(
  {
    bar: $('search-duplicates'),
    toggle: $('duplicate-summary'),
    closeAll: $('close-search-duplicates'),
    pages: $('duplicate-pages'),
    overflow: $('duplicate-overflow'),
    search: input,
  },
  (groups) =>
    closeSelectedTabs(
      groups.flatMap((group) => group.closeIds),
      groups,
    ),
);
function syncOrderHint() {
  $('order-hint').textContent = preview
    ? 'Most recent first'
    : input.value.trim()
      ? 'Exact first · then recent'
      : 'Most recent first';
}
function holdOrder() {
  if (preview || !results.length) return;
  orderHeld = true;
  selectionMoved = true;
  syncOrderHint();
}
function releaseOrder() {
  orderHeld = false;
  selectionMoved = false;
  followedTabId = undefined;
}
const picked = new Set();
const port = palettePort(chrome.runtime, (message) => {
  if (message.type === 'preview-ended' && preview?.token === message.token) window.close();
});
let indexedTabs, indexedWindow;
const openCopyCounts = new Map();
function syncDuplicateIndex(scopedTabs) {
  const scope = data.settings.currentWindow ? data.windowId : null;
  if (indexedTabs === tabs && indexedWindow === scope) return;
  indexedTabs = tabs;
  indexedWindow = scope;
  openCopyCounts.clear();
  let extra = 0;
  for (const { copies } of duplicateGroups(scopedTabs)) {
    extra += copies.length - 1;
    for (const tab of copies) openCopyCounts.set(tab.tabId, copies.length);
  }
  const organize = $('organize-tabs');
  const workspace = data.returnWorkspace;
  const label = workspace
    ? workspace.kind === 'review'
      ? 'Return to review'
      : 'Return to Organize'
    : 'Organize tabs';
  organize.href =
    workspace?.url || 'organize.html' + (data.currentId ? '?from=' + data.currentId : '');
  $('organize-label').textContent = label;
  const count = extra.toLocaleString();
  const duplicateLabel = count + (extra === 1 ? ' duplicated tab' : ' duplicated tabs');
  $('organize-dupes').textContent = extra ? ' (' + duplicateLabel + ')' : '';
  organize.title = extra ? label + ' · ' + duplicateLabel : label;
}
$('organize-tabs').addEventListener('click', async (event) => {
  const workspace = data?.returnWorkspace;
  if (!workspace || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  try {
    await request('return-to-organizer', { from: data.currentId, workspaceId: workspace.id });
    window.close();
  } catch (error) {
    notice(error.message);
    scheduleRefresh();
  }
});
function render(reset = true) {
  if (!data) return;
  const query = preview ? '' : input.value;
  const previous = layout.items[selected]?.id;
  const scopedTabs = tabs.filter(
    (tab) => !data.settings.currentWindow || tab.windowId === data.windowId,
  );
  syncDuplicateIndex(scopedTabs);
  if (preview) {
    const map = new Map(tabs.map((tab) => [tab.tabId, tab]));
    results = preview.ids
      .map((id) => map.get(id))
      .filter(Boolean)
      .map((item) => ({ ...item, match: {} }));
    selected = Math.max(
      0,
      results.findIndex((item) => item.tabId === preview.ids[preview.index]),
    );
  } else {
    const candidates = combine(
      scopedTabs,
      history,
      sources.tabs,
      sources.history && Boolean(query.trim()),
    );
    // Keep saved titles and folder paths searchable even when the address is already open.
    const matches = rank(sources.bookmarks ? candidates.concat(bookmarks) : candidates, query, {
      currentId: data.currentId,
    });
    const ranked = sources.tabs && sources.bookmarks ? preferMatchingOpenTabs(matches) : matches;
    // A restored tab is a deliberate navigation. Give it its ranked position
    // instead of appending it below every survivor in the frozen order.
    const target = pendingActionTarget();
    const restored =
      target?.action === 'restore' && ranked.find((item) => item.tabId === target.tabId);
    const grouped = groupResults(ranked, query, groupByDomain);
    results = stabilizeResults(results, grouped, orderHeld && !(restored && query.trim()));
    if (restored && !query.trim()) {
      results = [restored, ...results.filter((item) => item.id !== restored.id)];
    }
    orderHeld = true;
  }
  layout = resultLayout(results, {
    recent: !preview && !query.trim(),
    currentId: data.currentId,
    collapsed: collapsedSections,
  });
  if (!preview) {
    // Enter on a fresh Recent tabs list still switches to the previous tab.
    selected =
      reset || !previous
        ? Number(layout.hasOrigin && layout.rows.length > 1)
        : selectedAfterUpdate(layout.items, previous, selected);
  }
  const follow = followActionFocus();
  $('results').classList.toggle('has-origin', layout.hasOrigin);
  $('results').classList.toggle('has-previews', data.settings.tabPreviews);
  $('result-label').parentElement.hidden = layout.hasOrigin;
  const available = new Set(
    results.filter((item) => item.kind === 'tab').map((item) => item.tabId),
  );
  for (const id of picked) if (!available.has(id)) picked.delete(id);
  $('clear').hidden = !query;
  $('search-shortcut').hidden = Boolean(query);
  $('result-label').textContent = preview
    ? 'RECENT TABS'
    : query
      ? 'BEST MATCHES'
      : sources.tabs
        ? 'RECENT TABS'
        : sources.bookmarks
          ? 'BOOKMARKS'
          : 'SEARCH HISTORY';
  syncOrderHint();
  $('order-hint').hidden = !preview && !query && !sources.tabs;
  const tabCount = available.size,
    bookmarkCount = results.filter((item) => item.kind === 'bookmark').length,
    historyCount = results.length - tabCount - bookmarkCount;
  $('result-total').textContent = preview
    ? `${selected + 1} / ${results.length}`
    : [
        sources.tabs && `${tabCount.toLocaleString()} ${query ? 'matching ' : ''}tabs`,
        sources.bookmarks &&
          `${bookmarkCount.toLocaleString()} bookmark${bookmarkCount === 1 ? '' : 's'}`,
        sources.history &&
          (historyCount || (!sources.tabs && !sources.bookmarks)) &&
          `${historyCount.toLocaleString()} history results*`,
      ]
        .filter(Boolean)
        .join(' · ');
  $('result-total').title = sources.history
    ? 'Tab count is complete. History results are limited to the candidates returned by Chrome.'
    : 'Results from the enabled search sources.';
  $('empty').hidden = results.length > 0;
  $('results').hidden = !results.length;
  if (!results.length) {
    const none = !Object.values(sources).some(Boolean);
    const historyOnly = !sources.tabs && !sources.bookmarks && sources.history && !query.trim();
    $('empty-title').textContent = none
      ? 'Choose where to look.'
      : historyOnly
        ? 'What are you looking for?'
        : query
          ? 'No matching pages.'
          : 'A little space to think.';
    $('empty-message').textContent = none
      ? 'Turn on Tabs, History, or Bookmarks to start searching.'
      : historyOnly
        ? 'Type a title, website, or phrase to search your history.'
        : query
          ? 'Try a title, a website, or a few words you remember. Use quotes for an exact phrase.'
          : sources.bookmarks
            ? 'Saved bookmarks will appear here.'
            : 'Your open tabs will appear here.';
  }
  if (reset) $('results').scrollTop = 0;
  syncFilters();
  searchDuplicates.update(query.trim() && !preview ? results : [], data.currentId);
  syncSelection();
  syncUndo();
  renderRows(true);
  setSelected(selected, Boolean(preview) || follow);
}
function pendingActionTarget() {
  const target = data?.paletteFocus;
  return !preview &&
    target &&
    target.token !== appliedFocusToken &&
    Date.now() - target.at < 60_000 &&
    target.tabId === data.currentId
    ? target
    : null;
}
function followActionFocus() {
  const target = data?.paletteFocus;
  let scroll = false;
  if (!preview && target && target.token !== appliedFocusToken) {
    if (pendingActionTarget()) {
      followedTabId = target.tabId;
      if (target.action === 'restore') {
        const index = layout.items.findIndex(
          (item) => item.kind === 'tab' && item.tabId === target.tabId,
        );
        if (index !== -1) {
          selected = index;
          scroll = true;
        }
      }
    }
    appliedFocusToken = target.token;
    request('ack-palette-focus', { token: target.token }).catch(() => {});
  }
  const outside =
    !preview &&
    followedTabId != null &&
    followedTabId === data?.currentId &&
    !results.some((item) => item.kind === 'tab' && item.tabId === followedTabId);
  $('current-tab-notice').textContent = outside ? 'Current tab isn’t in these search results.' : '';
  $('current-tab-notice').hidden = !outside;
  return scroll;
}
function toggleSection(entry, pointer) {
  const previous = layout.items[selected]?.id;
  if (entry.expanded) collapsedSections.add(entry.key);
  else collapsedSections.delete(entry.key);
  layout = resultLayout(results, { collapsed: collapsedSections });
  selected = selectedAfterUpdate(layout.items, previous, entry.firstRow);
  if (pointer) input.focus({ preventScroll: true });
  renderRows(true);
  setSelected(selected, false);
}
function renderRows(force = false) {
  const list = $('results');
  const { start, end } = visibleRange(layout, list.scrollTop, list.clientHeight || 350);
  const range = `${start}:${end}`;
  if (!force && range === renderedStart) return;
  renderedStart = range;
  const focusedSection = document.activeElement?.dataset.sectionKey;
  let replacementFocus;
  const fragment = document.createDocumentFragment();
  const before = node('div');
  before.style.height = `${layout.entries[start]?.top || 0}px`;
  before.setAttribute('aria-hidden', 'true');
  fragment.append(before);
  layout.entries.slice(start, end).forEach((entry) => {
    if (entry.type === 'destinations') {
      const heading = node('div', 'destination-heading', 'Switch to');
      heading.setAttribute('role', 'presentation');
      fragment.append(heading);
      return;
    }
    if (entry.type === 'heading') {
      const heading = node('div', 'domain-heading');
      heading.setAttribute('role', 'presentation');
      const toggle = node('button', 'section-toggle');
      toggle.type = 'button';
      toggle.dataset.sectionKey = entry.key;
      toggle.setAttribute('aria-expanded', String(entry.expanded));
      const chevron = node('span', 'section-chevron');
      chevron.setAttribute('aria-hidden', 'true');
      toggle.append(
        chevron,
        node('span', 'section-label', entry.label),
        node('span', 'domain-count', entry.count.toLocaleString()),
      );
      toggle.addEventListener('click', (event) => toggleSection(entry, event.detail > 0));
      if (entry.key === focusedSection) replacementFocus = toggle;
      heading.append(toggle);
      fragment.append(heading);
      return;
    }
    const index = entry.index,
      item = layout.items[index],
      query = preview ? '' : input.value;
    const row = node('div', 'result');
    row.dataset.kind = item.kind;
    row.id = `result-${index}`;
    row.dataset.index = index;
    row.setAttribute('role', 'option');
    const isCurrent = item.kind === 'tab' && item.tabId === data.currentId;
    const isOrigin = layout.hasOrigin && index === 0;
    if (isOrigin) row.dataset.origin = '';
    else row.style.height = `${entry.height}px`;
    if (isCurrent) row.setAttribute('aria-current', 'page');
    row.setAttribute('aria-selected', String(index === selected));
    row.setAttribute('aria-posinset', index + 1);
    row.setAttribute('aria-setsize', layout.items.length);
    const icon = tabVisuals.icon(item, !isOrigin && data.settings.tabPreviews),
      copy = node('div', 'result-copy');
    const title = node('div', 'result-title');
    const pageTitle =
      isOrigin && item.title === item.url ? item._host || 'Untitled tab' : item.title;
    title.append(highlight(pageTitle, query));
    copy.append(title);
    if (!isOrigin) {
      const meta = node('div', 'result-meta');
      const url = node('span', 'result-url');
      url.append(highlight(displayUrl(item.url), query));
      meta.append(url);
      if (item.folder || item.group) {
        const label = node('span', 'meta-tag');
        label.append(highlight(item.folder || item.group, query));
        if (item.folder) label.title = item.folder;
        meta.append(label);
      }
      if (item.pinned) meta.append(node('span', 'meta-tag', 'Pinned'));
      if (item.audible) meta.append(node('span', 'meta-tag', 'Playing'));
      copy.append(meta);
    }
    // The highlighted title, address and group already show visible-field matches.
    // Spend the third line on a fuzzy match or on words from inside the page.
    if (query && /^(Page |Description$|Close match$)/.test(item.match.reason)) {
      const context = node('div', 'match-context');
      context.append(node('span', 'match-label', item.match.reason));
      if (/Page|Description/.test(item.match.reason)) {
        const snippet = excerpt(item, query);
        if (snippet) {
          context.append(document.createTextNode(' · '), highlight(snippet, query));
        }
      }
      copy.append(context);
    }
    if (!preview && item.kind === 'tab') {
      const check = node('button', 'pick-tab');
      check.setAttribute('role', 'checkbox');
      const mark = node('span', 'pick-mark');
      mark.setAttribute('aria-hidden', 'true');
      check.append(mark);
      syncCheckbox(check, item);
      check.title = `Select or deselect this tab · ${selectionKey} selects the highlighted tab`;
      check.addEventListener('click', (event) => {
        event.stopPropagation();
        togglePicked(item.tabId);
      });
      row.append(check);
    }
    const tail = node('div', 'result-end');
    const details = node('div', 'result-status');
    if (item.kind === 'history') details.append(node('span', 'result-tag', 'History'));
    if (item.kind === 'bookmark') details.append(node('span', 'result-tag', 'Bookmark'));
    if (isCurrent) {
      if (!isOrigin) details.append(node('span', 'current-tab-label', 'Current tab'));
    } else if (item.kind !== 'bookmark') {
      const when = recency(item.lastAccessed);
      const time = node('time', `recency recency--${when.tone}`, when.label);
      time.title = when.title;
      if (when.dateTime) time.setAttribute('datetime', when.dateTime);
      details.append(time);
    }
    const copies = item.kind === 'tab' && openCopyCounts.get(item.tabId);
    if (copies) {
      const duplicate = searchDuplicates.copyFor(item.tabId);
      const cue = node(
        'span',
        'duplicate-copy-cue',
        duplicate
          ? duplicate.keeping
            ? 'Kept copy'
            : 'Duplicated tab'
          : copies.toLocaleString() + ' copies',
      );
      if (duplicate) cue.dataset.keeping = String(duplicate.keeping);
      cue.title = copies.toLocaleString() + ' open tabs have this exact address.';
      details.append(cue);
    }
    const rowActions = node('div', 'row-actions');
    if (!isOrigin) {
      const enter = node('span', 'enter-key');
      if (layout.hasOrigin)
        enter.append(node('span', 'enter-verb', item.kind === 'tab' ? 'Switch' : 'Open'));
      enter.append(node('span', 'return-glyph', '↵'));
      rowActions.append(enter);
    }
    if (!preview && item.kind === 'tab') {
      const close = node('button', 'icon-button row-close', '×');
      close.title = 'Close tab · Undo available';
      close.setAttribute('aria-label', `Close ${item.title}`);
      close.disabled = busy;
      close.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
      });
      close.addEventListener('click', (event) => {
        event.stopPropagation();
        event.preventDefault();
        closeSingleTab(item.tabId);
      });
      rowActions.append(close);
    }
    tail.append(details, rowActions);
    row.append(icon, copy, tail);
    row.title = isOrigin
      ? `${pageTitle}\nClick to stay on this tab`
      : [item.title, item.url, item.folder || (item.group && `Group: ${item.group}`)]
          .filter(Boolean)
          .join('\n');
    row.addEventListener('click', (event) => {
      if (busy) return;
      if (!preview && item.kind === 'tab' && (event.metaKey || event.ctrlKey))
        togglePicked(item.tabId);
      else open(index);
    });
    if (isOrigin) {
      row.append($('origin-contour').content.cloneNode(true));
      const ledge = node('div', 'origin-ledge');
      ledge.setAttribute('role', 'presentation');
      ledge.style.height = `${entry.height}px`;
      row.setAttribute(
        'aria-label',
        `Current tab, ${pageTitle}${copies ? ', ' + copies + ' copies' : ''}`,
      );
      ledge.append(node('span', 'origin-label', 'Current tab'), row);
      fragment.append(ledge);
    } else fragment.append(row);
  });
  const after = node('div');
  after.style.height = `${layout.height - (layout.entries[end]?.top ?? layout.height)}px`;
  after.setAttribute('aria-hidden', 'true');
  fragment.append(after);
  list.replaceChildren(fragment);
  if (focusedSection) (replacementFocus ?? input).focus({ preventScroll: true });
  tabVisuals.afterRender();
}
function syncCheckbox(check, item) {
  const checked = picked.has(item.tabId);
  check.setAttribute('aria-checked', String(checked));
  check.setAttribute('aria-label', `${checked ? 'Deselect' : 'Select'} ${item.title}`);
  check.disabled = busy;
}
function setSelected(index, scroll = true) {
  const items = layout.items;
  $('enter-label').parentElement.hidden = !items.length;
  if (!items.length) {
    input.removeAttribute('aria-activedescendant');
    return;
  }
  selected = (index + items.length) % items.length;
  if (scroll) {
    selectionMoved = true;
    const list = $('results');
    const row = layout.rows[selected];
    if (row.scrollTop < list.scrollTop) list.scrollTop = row.scrollTop;
    else if (row.top + row.height > list.scrollTop + list.clientHeight)
      list.scrollTop = row.top + row.height - list.clientHeight;
    renderRows();
  }
  for (const row of $('results').querySelectorAll('[data-index]'))
    row.setAttribute('aria-selected', String(Number(row.dataset.index) === selected));
  input.setAttribute('aria-activedescendant', `result-${selected}`);
  const target = items[selected];
  $('enter-label').textContent =
    target.kind !== 'tab'
      ? 'open page'
      : target.tabId === data.currentId
        ? 'stay here'
        : 'switch to tab';
}
$('results').addEventListener('scroll', () => requestAnimationFrame(() => renderRows()), {
  passive: true,
});
for (const type of ['wheel', 'touchstart', 'pointerdown'])
  $('results').addEventListener(type, holdOrder, { passive: true });
new ResizeObserver(() => renderRows(true)).observe($('results'));
function togglePicked(id) {
  if (busy) return;
  holdOrder();
  if (picked.has(id)) picked.delete(id);
  else picked.add(id);
  syncSelection();
  input.focus({ preventScroll: true });
}
function syncSelection() {
  searchDuplicates.setBusy(busy);
  const count = results.filter((item) => item.kind === 'tab').length;
  $('select-all').hidden = !sources.tabs;
  $('selection-shortcut').parentElement.hidden = !sources.tabs;
  $('select-all').textContent = `Select all ${count.toLocaleString()} tabs`;
  $('select-all').disabled = !count || busy;
  $('selection-count').textContent = picked.size ? `${picked.size.toLocaleString()} selected` : '';
  $('clear-selection').hidden = !picked.size;
  $('bulk-bar').hidden = !picked.size;
  for (const id of ['close-tabs', 'group-tabs', 'bookmark-tabs', 'clear-selection'])
    $(id).disabled = busy;
  $('close-tabs-label').textContent =
    `Close ${picked.size.toLocaleString()} ${picked.size === 1 ? 'tab' : 'tabs'}`;
  const reason = splitAvailability(
    tabs.filter((tab) => picked.has(tab.tabId)),
    Boolean(data?.canSplit),
  );
  $('split-tabs').disabled = busy;
  $('split-tabs').setAttribute('aria-disabled', String(busy || Boolean(reason)));
  $('split-hint').textContent = reason;
  $('split-hint').hidden = !picked.size || !reason;
  for (const check of $('results').querySelectorAll('.pick-tab')) {
    const item = layout.items[Number(check.parentElement.dataset.index)];
    if (item?.kind === 'tab') syncCheckbox(check, item);
  }
}
function syncUndo() {
  undoBars.set(data?.undo, { disabled: busy, hidden: Boolean(preview) });
}
function setPreview(value) {
  preview = value || null;
  document.body.classList.toggle('is-switcher', Boolean(preview));
  $('switcher-heading').hidden = !preview;
  if (preview) {
    $('switcher-instructions').textContent = cycleShortcutHint(data?.commands);
    $('switcher-finish').textContent = 'Enter switches to the highlighted tab · Esc cancels';
    picked.clear();
    closeAction();
    port.send({ type: 'preview-seen', token: preview.token });
  }
}
$('cancel-preview').addEventListener('click', () => finishPreview(false));
function closePalette() {
  // Closing the UI must never depend on a working background connection.
  if (preview) request('finish-preview', { commit: false, token: preview.token }).catch(() => {});
  window.close();
}
$('close-palette').addEventListener('click', closePalette);
async function finishPreview(commit) {
  if (!preview) return;
  if (!commit) {
    closePalette();
    return;
  }
  try {
    await request('finish-preview', { commit, token: preview.token });
    window.close();
  } catch (error) {
    notice(error.message);
  }
}
function closeAction() {
  $('action-panel').hidden = true;
  action = null;
  document.querySelector('.palette').inert = false;
  input.focus({ preventScroll: true });
}
async function closeSingleTab(tabId) {
  if (busy || action) return;
  // If this row disappears, selectedAfterUpdate keeps the same slot or the
  // previous row at the end. A replacement active tab may be far offscreen.
  const index = layout.items.findIndex((item) => item.tabId === tabId);
  if (index === -1) return;
  setSelected(index, false);
  input.focus({ preventScroll: true });
  return closeSelectedTabs([tabId]);
}
async function closeSelectedTabs(tabIds, groups) {
  if (busy || action || !tabIds.length) return;
  holdOrder();
  busy = true;
  syncSelection();
  syncUndo();
  renderRows(true);
  try {
    const result = groups
      ? await request('close-duplicates', {
          groups: groups.map(({ url, keepIds, closeIds }) => ({ url, keepIds, closeIds })),
          windowId: data.settings.currentWindow ? data.windowId : null,
        })
      : await request('close-selected', { tabIds });
    // The Undo bars are the success feedback; keep notices for partial failures.
    notice(
      result.skipped
        ? `${result.skipped} ${result.skipped === 1 ? 'tab stayed' : 'tabs stayed'} open. ${result.protected?.[0]?.reason || 'The tabs changed or could not be closed.'}`
        : '',
    );
  } catch (error) {
    notice(error.message);
  } finally {
    busy = false;
    await refresh();
  }
}
function showAction(kind, folders = []) {
  if (!picked.size || busy) return;
  action = kind;
  actionIds = [...picked];
  $('action-cancel').textContent = 'Cancel';
  const count = actionIds.length.toLocaleString();
  $('action-title').textContent =
    kind === 'group' ? `Group ${count} tabs` : `Bookmark ${count} tabs`;
  $('action-description').textContent =
    kind === 'group'
      ? 'A new group is created in each affected window. Choosing an existing group moves selected tabs into its window.'
      : 'Choose an existing folder, or enter a name to create a subfolder. Duplicate addresses in that folder are skipped.';
  $('destination-label').hidden = false;
  $('new-name-label').hidden = false;
  $('destination').replaceChildren();
  if (kind === 'group') {
    const fresh = node('option', '', 'New group in each window');
    fresh.value = '';
    $('destination').append(fresh);
    for (const group of data.groups) {
      const option = node(
        'option',
        '',
        `${group.title || 'Unnamed group'} · window ${group.windowId}`,
      );
      option.value = group.id;
      $('destination').append(option);
    }
  } else
    for (const folder of folders) {
      const option = node('option', '', folder.title);
      option.value = folder.id;
      $('destination').append(option);
    }
  $('new-name').value = '';
  $('new-name').placeholder = kind === 'group' ? 'Group name' : 'New subfolder (optional)';
  $('action-confirm').textContent = kind === 'group' ? 'Add to group' : 'Save bookmarks';
  $('action-error').textContent = '';
  $('action-panel').hidden = false;
  document.querySelector('.palette').inert = true;
  $('destination').focus({ preventScroll: true });
}
$('select-all').addEventListener('click', () => {
  holdOrder();
  for (const item of results) if (item.kind === 'tab') picked.add(item.tabId);
  syncSelection();
  input.focus({ preventScroll: true });
});
$('clear-selection').addEventListener('click', () => {
  picked.clear();
  syncSelection();
  input.focus({ preventScroll: true });
});
$('close-tabs').addEventListener('click', () => closeSelectedTabs([...picked]));
$('group-tabs').addEventListener('click', () => showAction('group'));
$('split-tabs').addEventListener('click', async () => {
  if (busy || $('split-tabs').getAttribute('aria-disabled') === 'true') return;
  busy = true;
  syncSelection();
  try {
    await request('split-tabs', { tabIds: [...picked] });
    window.close();
  } catch (error) {
    notice(error.message);
  } finally {
    busy = false;
    await refresh();
  }
});
$('bookmark-tabs').addEventListener('click', async () => {
  if (busy || !picked.size) return;
  busy = true;
  syncSelection();
  try {
    const draft = await createBookmarkDraft(
      chrome,
      results.filter((tab) => picked.has(tab.tabId)),
    );
    await chrome.tabs.create({ url: chrome.runtime.getURL(`bookmarks.html?draft=${draft.id}`) });
    window.close();
  } catch (error) {
    notice(error.message);
  } finally {
    busy = false;
    syncSelection();
  }
});
let pendingBookmark;
$('bookmark-resume').addEventListener('click', async () => {
  if (!pendingBookmark) return;
  try {
    const url = chrome.runtime.getURL(`bookmarks.html?draft=${pendingBookmark.id}`);
    const existing = (await chrome.tabs.query({})).find((tab) => tab.url === url);
    if (existing) {
      await chrome.tabs.update(existing.id, { active: true });
      await chrome.windows.update(existing.windowId, { focused: true });
    } else await chrome.tabs.create({ url });
    window.close();
  } catch (error) {
    notice(error.message);
  }
});
pendingBookmarkDraft(chrome)
  .then((draft) => {
    pendingBookmark = draft;
    $('bookmark-resume-bar').hidden = !draft;
    if (draft)
      $('bookmark-resume-label').textContent = `Finish bookmarking ${draft.tabs.length} tabs`;
  })
  .catch(() => {});
$('bookmark-dismiss').addEventListener('click', async () => {
  if (!pendingBookmark) return;
  try {
    await discardBookmarkDraft(chrome, pendingBookmark.id);
    pendingBookmark = null;
    $('bookmark-resume-bar').hidden = true;
    input.focus();
  } catch (error) {
    notice(error.message);
  }
});
$('destination').addEventListener('change', () => {
  $('new-name-label').hidden = action === 'group' && Boolean($('destination').value);
});
$('action-cancel').addEventListener('click', closeAction);
$('action-confirm').addEventListener('click', async () => {
  if (busy || !action) return;
  busy = true;
  syncSelection();
  $('action-confirm').disabled = true;
  $('action-cancel').disabled = true;
  try {
    const kind = action;
    const result = await request(kind === 'group' ? 'group-tabs' : 'bookmark-tabs', {
      tabIds: actionIds,
      groupId:
        $('destination').value && kind === 'group' ? Number($('destination').value) : undefined,
      folderId: $('destination').value,
      title: $('new-name').value,
    });
    picked.clear();
    closeAction();
    notice(
      `${result.count} tabs ${kind === 'group' ? 'grouped.' : 'bookmarked.'}${result.skipped ? ` ${result.skipped} skipped.` : ''}${result.failed ? ` ${result.failed} could not be saved.` : ''}`,
    );
  } catch (error) {
    $('action-error').textContent = error.message;
  } finally {
    busy = false;
    $('action-confirm').disabled = false;
    $('action-cancel').disabled = false;
    await refresh();
  }
});
async function restoreBatch(id) {
  if (busy) return;
  busy = true;
  syncUndo();
  syncSelection();
  try {
    const result = await request('undo-close', { id });
    notice(
      `${result.count} ${result.count === 1 ? 'tab restored' : 'tabs restored'}.${result.failed ? ` ${result.failed} could not be reopened; retry with Restore.` : ''}${result.activationError ? ` ${result.activationError}` : ''}`,
    );
  } catch (error) {
    notice(error.message);
  } finally {
    busy = false;
    await refresh();
  }
}
async function open(index) {
  const item = layout.items[index];
  if (!item || opening || busy) return;
  opening = true;
  try {
    if (item.kind === 'tab') await request('activate', { tabId: item.tabId });
    else if (item.kind === 'bookmark')
      await request('open-bookmark', { bookmarkId: item.bookmarkId });
    else await request('open-history', { url: item.url });
    window.close();
  } catch (error) {
    notice(error.message);
    await refresh();
  } finally {
    opening = false;
  }
}
async function fetchHistory(query, version) {
  if (!query.trim()) return;
  try {
    const items = await request('history', { query });
    if (version !== searchVersion || !sources.history) return;
    history = items.map(prepare);
    render(false);
  } catch {
    if (version === searchVersion)
      notice('History could not be read. Tab search is still available.');
  }
}
async function updateSettings(patch) {
  releaseOrder();
  const old = { ...data.settings };
  data.settings = { ...old, ...patch };
  render();
  try {
    data.settings = await request('settings', { settings: patch });
    syncFilters();
  } catch (error) {
    data.settings = old;
    render();
    notice(error.message);
  }
}
async function refresh() {
  const version = ++refreshVersion;
  try {
    const snapshot = await request('snapshot');
    if (version !== refreshVersion) return;
    data = snapshot;
    tabs = data.tabs.map(prepare);
    applyTheme(data.settings.theme);
    setPreview(data.preview);
    render(false);
    if (location.search.includes('switcher') && !preview) window.close();
    const shortcut = data.commands.find((command) => command.name === '_execute_action')?.shortcut;
    $('search-shortcut').textContent = shortcut ? shortcutLabel(shortcut) : 'Set shortcut';
    if (!shortcut) notice('Search shortcut is unassigned. Open settings to choose one.');
    if (uiBuild && snapshot.version !== uiBuild) reloadNotice();
  } catch (error) {
    notice(error.message);
  }
}
input.addEventListener('input', () => {
  collapsedSections.clear();
  picked.clear();
  releaseOrder();
  searchVersion++;
  history = [];
  clearTimeout(timer);
  render();
  if (data && sources.history && input.value.trim()) {
    const version = searchVersion,
      query = input.value;
    timer = setTimeout(() => fetchHistory(query, version), 110);
  }
});
input.addEventListener('keydown', (event) => {
  if (event.isComposing || preview || action) return;
  if (
    event.key === 'Enter' &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey
  ) {
    event.preventDefault();
    if (event.repeat || busy) return;
    const item = layout.items[selected];
    if (item?.kind === 'tab') togglePicked(item.tabId);
    else if (item)
      notice(
        `Only open tabs can be selected. Press Enter to open this ${item.kind === 'bookmark' ? 'bookmark' : 'history result'}.`,
      );
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    holdOrder();
    setSelected(selected + (event.key === 'ArrowDown' ? 1 : -1));
  } else if (event.key === 'Enter') {
    event.preventDefault();
    open(selected);
  }
});
document.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if (action) {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      closeAction();
    }
    if (event.key === 'Tab') {
      const controls = [...$('action-panel').querySelectorAll('button,input,select')].filter(
        (el) => !el.disabled && el.offsetParent,
      );
      const next =
        (controls.indexOf(document.activeElement) + (event.shiftKey ? -1 : 1) + controls.length) %
        controls.length;
      event.preventDefault();
      controls[next]?.focus();
    }
    return;
  }
  if (preview) {
    if (event.key === 'Escape') {
      event.preventDefault();
      finishPreview(false);
    } else if (event.key === 'Enter' && event.target !== versionLink) {
      event.preventDefault();
      finishPreview(true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      request('command', { name: event.key === 'ArrowDown' ? 'cycle-older' : 'cycle-newer' }).catch(
        (error) => notice(error.message),
      );
    }
    return;
  }
  const bulkModifier = isMac
    ? event.ctrlKey && event.metaKey && !event.altKey
    : event.altKey && !event.ctrlKey && !event.metaKey;
  if (
    picked.size &&
    bulkModifier &&
    !event.defaultPrevented &&
    !event.shiftKey &&
    !event.getModifierState('AltGraph')
  ) {
    const button = bulkShortcuts.get(event.key.toLowerCase());
    if (button) {
      event.preventDefault();
      if (!event.repeat && !button.disabled && button.getAttribute('aria-disabled') !== 'true')
        button.click();
      return;
    }
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    closePalette();
  }
  if ((event.metaKey || event.ctrlKey) && /^[1-9]$/.test(event.key)) {
    event.preventDefault();
    open(Number(event.key) - 1);
  }
  // Optional navigation from inside the palette, independent of global assignments.
  if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    request('command', { name: event.key === 'ArrowLeft' ? 'cycle-older' : 'cycle-newer' }).catch(
      (error) => notice(error.message),
    );
  }
});
$('clear').addEventListener('click', () => {
  input.value = '';
  input.dispatchEvent(new Event('input'));
  input.focus();
});
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
for (const key of ['tabs', 'history'])
  $(`${key}-filter`).addEventListener('click', () => {
    if (!data) return;
    sources[key] = !sources[key];
    releaseOrder();
    render();
    if (sources.history && input.value.trim()) fetchHistory(input.value, ++searchVersion);
    input.focus();
  });
let bookmarkRead = 0;
let bookmarkTimer;
let bookmarkEvents = [];
function disableBookmarkSearch() {
  sources.bookmarks = false;
  bookmarks = [];
  bookmarkRead++;
  clearTimeout(bookmarkTimer);
  for (const event of bookmarkEvents) event.removeListener(scheduleBookmarkRead);
  bookmarkEvents = [];
  releaseOrder();
  render();
}
async function readBookmarks() {
  const version = ++bookmarkRead;
  try {
    const tree = await chrome.bookmarks.getTree();
    if (version !== bookmarkRead || !sources.bookmarks) return;
    bookmarks = bookmarkPages(tree).map(prepare);
    render(false);
  } catch {
    if (version !== bookmarkRead) return;
    disableBookmarkSearch();
    notice('Chrome could not read your bookmarks. Click Bookmarks to try again.');
  }
}
function scheduleBookmarkRead() {
  clearTimeout(bookmarkTimer);
  bookmarkRead++;
  bookmarkTimer = setTimeout(readBookmarks, 100);
}
$('bookmarks-filter').addEventListener('click', async () => {
  if (!data) return;
  const button = $('bookmarks-filter');
  if (sources.bookmarks) {
    disableBookmarkSearch();
    input.focus();
    return;
  }
  button.disabled = true;
  try {
    // Request from the click itself so Chrome can verify the user gesture.
    if (!(await chrome.permissions.request({ permissions: ['bookmarks'] }))) {
      notice('Allow bookmark access to search saved pages.');
      return;
    }
    sources.bookmarks = true;
    notice('');
    const api = chrome.bookmarks;
    bookmarkEvents = [api.onCreated, api.onChanged, api.onMoved, api.onRemoved];
    for (const event of bookmarkEvents) event.addListener(scheduleBookmarkRead);
    releaseOrder();
    await readBookmarks();
  } catch {
    disableBookmarkSearch();
    notice('Chrome could not enable bookmark search. Click Bookmarks to try again.');
  } finally {
    button.disabled = false;
    input.focus();
  }
});
chrome.permissions.onRemoved.addListener(({ permissions = [] }) => {
  if (sources.bookmarks && permissions.includes('bookmarks')) disableBookmarkSearch();
});
$('window-filter').addEventListener(
  'click',
  () => data && updateSettings({ currentWindow: !data.settings.currentWindow }),
);
$('domain-filter').addEventListener('click', async () => {
  groupByDomain = !groupByDomain;
  releaseOrder();
  render();
  input.focus();
  try {
    await chrome.storage.local.set({ groupByDomain });
  } catch (error) {
    notice(`Could not save domain grouping: ${error.message}`);
  }
});

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, 100);
}
chrome.tabs.onRemoved.addListener(scheduleRefresh);
chrome.tabs.onActivated.addListener(scheduleRefresh);
chrome.tabs.onUpdated.addListener(scheduleRefresh);
chrome.tabs.onCreated.addListener(scheduleRefresh);
chrome.windows.onCreated.addListener(syncWindowScope);
chrome.windows.onRemoved.addListener(syncWindowScope);
chrome.windows.onFocusChanged.addListener(scheduleRefresh);
chrome.tabs.onAttached.addListener(scheduleRefresh);
chrome.tabs.onDetached.addListener(scheduleRefresh);
window.addEventListener('pagehide', tabVisuals.clear);
chrome.runtime.onMessage.addListener((message) => {
  if (!data?.settings.tabPreviews) return;
  if (message.type === 'tab-thumbnails-cleared') {
    tabVisuals.clear();
    renderRows(true);
  } else if (message.type === 'tab-thumbnail-changed' && tabVisuals.invalidate(message.tabId)) {
    renderRows(true);
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.settings || changes.closedBatches)) scheduleRefresh();
  if (area === 'session' && changes.paletteFocus?.newValue) scheduleRefresh();
  if (area === 'session' && changes.preview) {
    if (!changes.preview.newValue && preview) {
      window.close();
      return;
    }
    setPreview(changes.preview.newValue);
    render(false);
  }
});
try {
  groupByDomain = (await chrome.storage.local.get('groupByDomain')).groupByDomain !== false;
} catch {}
await Promise.all([refresh(), syncWindowScope()]);
input.focus();
