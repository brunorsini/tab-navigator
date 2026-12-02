import { searchDuplicateGroups } from './duplicates.js';

// A search may include an unrepeated fragment or query with the same page title.
// Include those addresses when choosing the text that identifies the repeated page.
export function duplicateAddressHints(groups, results) {
  const byTitle = new Map(groups.map((group) => [group.title, new Set()]));
  for (const item of results) {
    if (item.kind === 'tab' && /^https?:\/\//.test(item.url))
      byTitle.get(item.title)?.add(item.url);
  }
  const hints = new Map();
  for (const addresses of byTitle.values()) {
    if (addresses.size < 2) continue;
    const urls = [...addresses].map((address) => new URL(address));
    const sharedOrigin = urls.every((url) => url.origin === urls[0].origin);
    const sharedPath = sharedOrigin && urls.every((url) => url.pathname === urls[0].pathname);
    const sharedQuery = sharedPath && urls.every((url) => url.search === urls[0].search);
    for (const address of addresses) {
      const url = new URL(address);
      const path = url.href.slice(url.origin.length);
      const queryAndHash = path.slice(url.pathname.length);
      let hint = url.href;
      if (sharedOrigin) hint = path;
      if (sharedPath) hint = queryAndHash || url.pathname;
      if (sharedQuery && url.hash) hint = url.hash;
      hints.set(address, hint);
    }
  }
  return hints;
}

const INLINE_LIMIT = 2;

export function createSearchDuplicates(
  { bar, toggle, closeAll, pages, overflow, search },
  closeGroups,
) {
  let groups = [],
    hints = new Map(),
    closable = 0,
    busy = false;
  const copies = new Map();

  function closeDetails() {
    overflow.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (!toggle.hidden) toggle.textContent = `Show ${groups.length - INLINE_LIMIT} more`;
    overflow.replaceChildren();
  }

  function pageRow(group) {
    const row = document.createElement('li');
    row.className = 'duplicate-page';

    const info = document.createElement('div');
    info.className = 'duplicate-page-info';
    info.title = group.title + '\n' + group.url;
    const title = document.createElement('span');
    title.className = 'duplicate-page-title';
    title.textContent = group.title;
    info.append(title);
    const hint = hints.get(group.url);
    if (hint) {
      const address = document.createElement('span');
      address.className = 'duplicate-page-address';
      address.textContent = hint;
      address.title = group.url;
      info.append(address);
    }

    const count = document.createElement('span');
    count.className = 'duplicate-copy-count';
    count.textContent = `${group.count} copies`;

    const button = document.createElement('button');
    button.className = 'duplicate-close text-button';
    button.dataset.duplicateUrl = group.url;
    const extras = group.closeIds.length;
    button.textContent = extras ? `Close ${extras}` : 'Kept';
    if (!extras) button.dataset.protected = '';
    button.disabled = busy || !extras;
    button.title = extras
      ? `Keep ${group.keepIds.length} of these copies. Undo is available for one minute.`
      : 'These copies are active, pinned, or playing audio.';
    button.setAttribute(
      'aria-label',
      extras
        ? `Close ${extras} duplicated ${extras === 1 ? 'tab' : 'tabs'} for ${group.title}, ${group.url}`
        : `All ${group.count} copies of ${group.title} are in use`,
    );
    button.addEventListener('click', () => {
      search.focus({ preventScroll: true });
      closeGroups([group]);
    });
    row.append(info, count, button);
    return row;
  }

  function fill(list, items) {
    list.replaceChildren(...items.map(pageRow));
  }

  function setBusy(value) {
    if (busy === value) return;
    busy = value;
    closeAll.disabled = busy || !closable;
    for (const button of bar.querySelectorAll('[data-duplicate-url]')) {
      button.disabled = busy || button.hasAttribute('data-protected');
    }
  }

  function update(results, currentId) {
    const focused = document.activeElement;
    const focusedUrl = focused?.dataset.duplicateUrl;
    groups = searchDuplicateGroups(results, currentId);
    bar.hidden = !groups.length;
    copies.clear();
    if (bar.hidden) {
      if (bar.contains(focused)) search.focus({ preventScroll: true });
      pages.replaceChildren();
      closeDetails();
      return;
    }
    hints = duplicateAddressHints(groups, results);
    for (const group of groups) {
      for (const id of group.keepIds) copies.set(id, { count: group.count, keeping: true });
      for (const id of group.closeIds) copies.set(id, { count: group.count, keeping: false });
    }
    closable = groups.reduce((n, group) => n + group.closeIds.length, 0);
    closeAll.textContent = `Close all ${closable} duplicated ${closable === 1 ? 'tab' : 'tabs'}`;
    // A single page already has its own Close button.
    closeAll.hidden = groups.length < 2 || !closable;
    closeAll.disabled = busy || !closable;
    closeAll.title =
      'Keep a copy of each page. Active, pinned and audible tabs stay open. Undo is available.';
    fill(pages, groups.slice(0, INLINE_LIMIT));
    toggle.hidden = groups.length <= INLINE_LIMIT;
    if (toggle.hidden || overflow.hidden) closeDetails();
    else fill(overflow, groups.slice(INLINE_LIMIT));

    if (focusedUrl) {
      const replacement = [...bar.querySelectorAll('[data-duplicate-url]')].find(
        (button) => button.dataset.duplicateUrl === focusedUrl && !button.disabled,
      );
      (replacement || search).focus({ preventScroll: true });
    } else if ((focused === toggle && toggle.hidden) || (focused === closeAll && closeAll.hidden)) {
      search.focus({ preventScroll: true });
    }
  }

  toggle.addEventListener('click', () => {
    if (!overflow.hidden) return closeDetails();
    overflow.hidden = false;
    toggle.textContent = 'Show fewer';
    toggle.setAttribute('aria-expanded', 'true');
    fill(overflow, groups.slice(INLINE_LIMIT));
  });
  closeAll.addEventListener('click', () => {
    search.focus({ preventScroll: true });
    closeGroups(groups.filter((group) => group.closeIds.length));
  });
  for (const event of ['pointerdown', 'focusin'])
    document.addEventListener(event, (e) => {
      if (!overflow.hidden && !bar.contains(e.target)) closeDetails();
    });
  bar.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || overflow.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    closeDetails();
    toggle.focus();
  });
  return { update, setBusy, copyFor: (tabId) => copies.get(tabId) };
}
