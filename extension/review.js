import { request, applyTheme } from './lib/client.js';
import {
  refreshDuplicateGroups,
  defaultClosures,
  duplicateClosePlan,
  refreshClosures,
} from './lib/duplicates.js';
import { normalize } from './lib/search.js';
import { recency } from './lib/recency.js';
import { createUndoBars } from './lib/undo-bars.js';
import { renderReviewLayout } from './lib/review-layout.js';
import { loadStateLabel, mountReviewTotal } from './review-total.js';

const el = (tag, cls, text) => {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  if (text != null) item.textContent = text;
  return item;
};
function pageTitle(copies, url) {
  // Chrome may temporarily name a restored tab after its host or address.
  const address = new URL(url);
  const short = (value) =>
    value
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/(?:www\.)?|^www\./, '')
      .replace(/\/$/, '');
  const placeholders = new Set([short(url), short(address.host), 'untitled tab']);
  let sleepingTitle;
  for (const tab of copies) {
    const title = tab.title?.trim();
    if (!title || placeholders.has(short(title))) continue;
    if (!tab.discarded) return title;
    sleepingTitle ||= title;
  }
  return sleepingTitle;
}
async function mountReview(host, { getContext, onRefresh, onBusy, onTabAction } = {}) {
  const embedded = Boolean(getContext);
  renderReviewLayout(host, embedded);
  const $ = (id) => host.querySelector('#' + id);
  const stopTotal = embedded ? null : mountReviewTotal(host);
  const params = new URLSearchParams(location.search);
  const selectionToken = !embedded && params.get('selection');
  let sourceId = Number(params.get('from'));
  let context, scopedWindowId;
  let focusedUrl,
    focusedTitle,
    focusedCopies = [],
    localCopies = 0,
    outsideCopies = 0;
  let data,
    groups = [],
    closing = new Set(),
    mode = 'duplicates',
    report = null,
    reviewed = new Set(),
    selectedIds = [];
  let limit = 20,
    busy = false,
    metadataVersion = 0;
  const undoBars = createUndoBars($('undo-bars'), { document, restore: restoreBatch });
  const expanded = new Set();
  const explicitlyMarked = new Map();
  const labels = {
    clear: 'No edits detected',
    possible: 'Possible unsaved input',
    unknown: 'Not checked',
  };
  const message = (text, error = false) => {
    $('review-notice').textContent = text;
    $('review-notice').hidden = !text;
    $('review-notice').classList.toggle('error', error);
  };
  const actionMenu = onTabAction ? el('div', 'copy-action-menu') : null;
  let menuGroup,
    cardsPending = false;
  if (actionMenu) {
    actionMenu.popover = 'auto';
    host.append(actionMenu);
    actionMenu.addEventListener('toggle', () => {
      if (actionMenu.matches(':popover-open')) return;
      menuGroup = null;
      if (cardsPending && actionMenu.isConnected) renderCards();
    });
    const bookmarkShown = el('button', 'subtle-button', 'Bookmark shown pages…');
    bookmarkShown.id = 'bookmark-shown';
    bookmarkShown.onclick = () =>
      onTabAction(
        'bookmark',
        visibleGroups().flatMap((group) => group.copies),
        $('heading').textContent,
      );
    $('duplicates-tools').append(bookmarkShown);
  }
  function moreActions(group, targets, name) {
    const trigger = el('button', 'copy-more-actions', '•••');
    const all = targets.length > 1;
    const label = 'Actions for ' + (all ? targets.length + ' copies of ' : '') + name;
    trigger.setAttribute('aria-label', label);
    trigger.title = label;
    trigger.popoverTargetElement = actionMenu;
    trigger.addEventListener('click', (event) => {
      event.preventDefault();
      if (busy) return;
      actionMenu.hidePopover();
      menuGroup = { url: targets[0].url, ids: new Set(group.copies.map((tab) => tab.tabId)) };
      const bookmark = el('button', '', 'Bookmark…');
      const close = el(
        'button',
        'close-now',
        all ? 'Close all ' + targets.length + ' copies' : 'Close this tab',
      );
      bookmark.onclick = () => {
        actionMenu.hidePopover();
        onTabAction('bookmark', targets, name);
      };
      close.onclick = () => {
        actionMenu.hidePopover();
        if (group.copies.length > 1) closeDuplicateGroups([group], targets);
        else onTabAction('close', targets, name);
      };
      actionMenu.replaceChildren(bookmark, close);
      actionMenu.showPopover();
      const anchor = trigger.getBoundingClientRect();
      const menu = actionMenu.getBoundingClientRect();
      actionMenu.style.left =
        Math.max(6, Math.min(innerWidth - menu.width - 6, anchor.right - menu.width)) + 'px';
      actionMenu.style.top =
        (anchor.bottom + menu.height + 6 <= innerHeight
          ? anchor.bottom + 4
          : Math.max(6, anchor.top - menu.height - 4)) + 'px';
      bookmark.focus({ preventScroll: true });
    });
    return trigger;
  }
  function favicon(url) {
    const icon = el('span', 'site-icon', new URL(url).hostname[0].toUpperCase());
    icon.setAttribute('aria-hidden', 'true');
    const image = el('img', 'favicon');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    const src = new URL(chrome.runtime.getURL('/_favicon/'));
    src.searchParams.set('pageUrl', url);
    src.searchParams.set('size', '32');
    image.addEventListener('load', () => {
      icon.firstChild.textContent = '';
      image.classList.add('loaded');
      icon.classList.add('has-favicon');
    });
    image.addEventListener('error', () => image.remove());
    image.src = src.href;
    icon.append(image);
    return icon;
  }
  function visibleGroups() {
    const q = context?.url ? '' : normalize($('filter').value.trim());
    return groups.filter(
      (group) =>
        !q ||
        normalize(group.url + ' ' + group.copies.map((tab) => tab.title).join(' ')).includes(q),
    );
  }
  function syncSummary() {
    const isReview = mode === 'review',
      visible = visibleGroups();
    if (actionMenu) $('bookmark-shown').hidden = !visible.length;
    const copies = isReview
      ? report.rows.length
      : visible.reduce((n, group) => n + group.copies.length, 0);
    const plan = isReview ? [] : duplicateClosePlan(visible, closing, explicitlyMarked);
    const count = isReview
      ? reviewed.size
      : plan.reduce((sum, group) => sum + group.closeIds.length, 0);
    const allCopyGroups = plan.filter((group) => group.closeAll).length;
    const filtering = !isReview && !context?.url && Boolean($('filter').value.trim());
    $('filter-scope').hidden = !filtering;
    $('filter-scope').textContent = filtering
      ? `Showing ${visible.length.toLocaleString()} of ${groups.length.toLocaleString()} repeated ${groups.length === 1 ? 'page' : 'pages'}${embedded && context.label !== 'All tabs' ? ' in this selection' : scopedWindowId != null ? ' in this window' : ''}. Actions apply only to matches.`
      : '';
    $('keep-all').textContent = filtering ? 'Keep all matches' : 'Keep all';
    const possible = isReview
      ? report.rows.filter((tab) => reviewed.has(tab.tabId) && tab.check.status === 'possible')
          .length
      : 0;
    const unknown = isReview
      ? report.rows.filter((tab) => reviewed.has(tab.tabId) && tab.check.status === 'unknown')
          .length
      : 0;
    $('stat-one').textContent = (isReview ? copies - count : visible.length).toLocaleString();
    $('stat-one-label').textContent = isReview
      ? 'staying open'
      : visible.length === 1
        ? 'repeated page'
        : 'repeated pages';
    const extra = copies - visible.length;
    $('stat-two').textContent = (embedded ? extra : copies).toLocaleString();
    if (isReview) $('stat-two-label').textContent = copies === 1 ? 'tab reviewed' : 'tabs reviewed';
    else
      $('stat-two-label').textContent = embedded
        ? extra === 1
          ? 'duplicated tab'
          : 'duplicated tabs'
        : 'open copies';
    $('stat-three').textContent = count.toLocaleString();
    $('stat-three-label').textContent = 'marked to close';
    $('plan-summary').textContent = isReview
      ? `${count} to close · ${copies - count} staying open`
      : `${copies - count} to keep · ${count} to close`;
    $('plan-detail').textContent = isReview
      ? possible || unknown
        ? `${possible ? `${possible} with possible unsaved input. ` : ''}${unknown ? `${unknown} not checked. ` : ''}Undo restores addresses, not unsaved work.`
        : 'Undo restores addresses, not unsaved work. We check again before closing.'
      : allCopyGroups
        ? `Every copy of ${allCopyGroups === 1 ? 'one page' : allCopyGroups + ' pages'} is marked to close in this list.`
        : 'Only marked copies in the groups shown will close.';
    $('plan-detail').classList.toggle('risk', Boolean(possible || unknown || allCopyGroups));
    const primary = $('primary');
    primary.dataset.closeAll = String(allCopyGroups > 0);
    let actionLabel = `Close ${count} ${count === 1 ? 'tab' : 'tabs'}`;
    if (allCopyGroups > 0 && count === copies) actionLabel = `Close all ${count} copies`;
    if (isReview && !report.token)
      actionLabel = `Review ${count} ${count === 1 ? 'closure' : 'closures'} →`;
    primary.textContent = busy ? 'Working…' : actionLabel;
    $('primary').disabled = busy || !count || !data?.closeReviewVersion;
    undoBars.set(data?.undo, { disabled: busy });
    for (const node of host.querySelectorAll(
      '.copy-controls button,.review-tools button,.review-tools input,.card-more',
    ))
      node.disabled = busy;
    for (const button of host.querySelectorAll('.group-close'))
      button.disabled = busy || !Number(button.dataset.count) || !data?.closeReviewVersion;
  }
  function choose(tab, value) {
    if (busy) return;
    const set = mode === 'review' ? reviewed : closing;
    if (mode === 'duplicates') {
      if (value) explicitlyMarked.set(tab.tabId, tab.url);
      else explicitlyMarked.delete(tab.tabId);
    }
    if (value) set.add(tab.tabId);
    else set.delete(tab.tabId);
    if (mode === 'review') {
      const unknown = report.rows.filter((row) => row.check.status === 'unknown');
      $('include-unchecked').checked =
        Boolean(unknown.length) && unknown.every((row) => reviewed.has(row.tabId));
    }
    renderCards();
    syncSummary();
  }
  function copyRow(tab, mostRecentId, groupTitle, group) {
    const isReview = mode === 'review',
      set = isReview ? reviewed : closing,
      close = set.has(tab.tabId);
    const row = el('div', 'copy-row');
    row.dataset.choice = close ? 'close' : 'keep';
    row.dataset.tab = tab.tabId;
    row.append(el('span', 'choice-label', close ? '− CLOSE' : '✓ KEEP'));
    const windowLabel = `Window ${windowNumber(tab.windowId)}`;
    const titleInHeading = context?.url && (!pageTitle([tab], tab.url) || tab.title === groupTitle);
    const copy = el('div'),
      title = el('div', 'copy-title', titleInHeading ? windowLabel : tab.title || tab.url),
      meta = el('div', 'copy-meta');
    const when = recency(tab.lastAccessed),
      time = el(
        'time',
        `recency recency--${when.tone}`,
        when.tone === 'unknown' ? 'Last use unknown' : `Used ${when.label}`,
      );
    time.title = when.title;
    if (when.dateTime) time.setAttribute('datetime', when.dateTime);
    if (!titleInHeading) meta.append(el('span', '', windowLabel), el('span', '', '·'));
    meta.append(time);
    if (!isReview && tab.tabId === mostRecentId)
      meta.append(el('span', 'tag recommended', 'Most recent in this group'));
    if (tab.group) meta.append(el('span', 'tag', tab.group));
    if (tab.discarded === true) meta.append(el('span', 'tag', 'Unloaded'));
    if (tab.pinned) meta.append(el('span', 'tag', 'Pinned'));
    if (tab.audible) meta.append(el('span', 'tag', 'Playing audio'));
    if (tab.active || tab.tabId === sourceId) meta.append(el('span', 'tag', 'Active tab'));
    const check = isReview ? tab.check : null;
    if (check) meta.append(el('span', `tag ${check.status}`, labels[check.status]));
    copy.append(title, meta);
    if (isReview) {
      copy.append(el('div', 'duplicate-address', tab.url), el('p', 'copy-reason', check.reason));
    }
    row.append(copy);
    const controls = el('div', 'copy-controls'),
      visit = el('button', 'visit-copy', 'Visit ↗');
    visit.setAttribute('aria-label', `Visit ${tab.title || tab.url}`);
    visit.addEventListener('click', () =>
      request('visit-tab', { tabId: tab.tabId, url: tab.url }).catch((error) =>
        message(error.message, true),
      ),
    );
    const toggle = el('div', 'choice-switch');
    toggle.setAttribute('role', 'group');
    toggle.setAttribute('aria-label', `Action for ${tab.title || tab.url}`);
    for (const [text, value] of [
      ['Keep', false],
      [isReview ? 'Close' : 'Mark to close', true],
    ]) {
      const button = el('button', value ? 'close-choice' : '', text);
      button.dataset.tab = tab.tabId;
      button.dataset.choice = value ? 'close' : 'keep';
      button.setAttribute('aria-pressed', String(close === value));
      button.setAttribute('aria-label', `${text} ${tab.title || tab.url}`);
      button.addEventListener('click', () => choose(tab, value));
      toggle.append(button);
    }
    controls.append(visit, toggle);
    if (actionMenu && group) controls.append(moreActions(group, [tab], tab.title || tab.url));
    row.append(controls);
    return row;
  }
  function windowNumber(id) {
    return [...new Set((data?.tabs || []).map((tab) => tab.windowId))].indexOf(id) + 1 || '?';
  }
  function renderCards() {
    if (actionMenu?.matches(':popover-open')) {
      const current =
        visibleGroups().find((group) => group.url === menuGroup.url)?.copies ??
        (context?.url === menuGroup.url ? focusedCopies : []);
      // Background tab events can arrive between opening the menu and choosing
      // an action. Keep its anchor steady while the same copies are available.
      if (
        mode === 'duplicates' &&
        current.length === menuGroup.ids.size &&
        current.every((tab) => menuGroup.ids.has(tab.tabId))
      ) {
        cardsPending = true;
        return;
      }
      actionMenu.hidePopover();
    }
    cardsPending = false;
    const focus = document.activeElement?.dataset;
    const focusKey = focus?.tab ? { tab: focus.tab, choice: focus.choice } : null;
    const fragment = document.createDocumentFragment();
    let total;
    if (mode === 'review') {
      total = report.rows.length;
      const card = el('section', 'duplicate-card');
      for (const tab of report.rows.slice(0, limit)) card.append(copyRow(tab));
      fragment.append(card);
    } else {
      const visible = visibleGroups();
      total = visible.length;
      for (const group of visible.slice(0, limit)) {
        const card = el('section', 'duplicate-card'),
          heading = el('div', 'duplicate-heading'),
          copy = el('div', 'duplicate-heading-copy');
        const singlePage = Boolean(context?.url);
        const title = singlePage ? focusedTitle : pageTitle(group.copies, group.url) || group.url;
        if (!singlePage) copy.append(el('h2', '', title));
        const address = el('div', 'duplicate-address', group.url);
        address.title = group.url;
        copy.append(address);
        const [plan] = duplicateClosePlan([group], closing, explicitlyMarked);
        const count = plan?.closeIds.length ?? 0;
        const closeAll = plan?.closeAll === true;
        const label = closeAll
          ? `Close all ${count} copies`
          : `Close ${count} ${count === 1 ? 'copy' : 'copies'}`;
        const actions = el('div', 'duplicate-actions'),
          closeGroup = el('button', 'primary-button group-close', label);
        closeGroup.dataset.count = count;
        closeGroup.dataset.closeAll = String(closeAll);
        closeGroup.disabled = busy || !count || !data?.closeReviewVersion;
        closeGroup.setAttribute('aria-label', `${label} of ${title}`);
        closeGroup.addEventListener('click', () => closeDuplicateGroups([group]));
        const keptLabel =
          embedded && context.label !== 'All tabs'
            ? 'No copies kept in this selection'
            : scopedWindowId != null
              ? 'No copies kept in this window'
              : 'No copies kept';
        actions.append(
          el('span', 'duplicate-counter', closeAll ? keptLabel : `${group.copies.length} copies`),
          closeGroup,
        );
        heading.append(favicon(group.url), copy);
        if (!singlePage) heading.append(actions);
        if (actionMenu)
          (singlePage ? heading : actions).append(
            moreActions(group, group.copies, title || group.url),
          );
        card.append(heading);
        const shown = expanded.has(group.url) ? group.copies : group.copies.slice(0, 5);
        const mostRecent = group.copies.reduce((latest, tab) =>
          (tab.lastAccessed || 0) > (latest.lastAccessed || 0) ? tab : latest,
        );
        shown.forEach((tab) => card.append(copyRow(tab, mostRecent.tabId, title, group)));
        if (group.copies.length > 5) {
          const more = el(
            'button',
            'card-more',
            expanded.has(group.url)
              ? 'Show fewer copies'
              : `Show all ${group.copies.length} copies`,
          );
          more.addEventListener('click', () => {
            if (expanded.has(group.url)) expanded.delete(group.url);
            else expanded.add(group.url);
            renderCards();
          });
          card.append(more);
        }
        fragment.append(card);
      }
    }
    $('cards').replaceChildren(fragment);
    $('show-more').hidden = total <= limit;
    $('show-more').textContent = `Show ${Math.min(20, total - limit)} more`;
    $('empty-review').hidden = total > 0;
    if (actionMenu && context?.url) {
      $('empty-review').querySelector('.copy-more-actions')?.remove();
      if (!total && focusedCopies.length === 1)
        $('empty-review').append(
          moreActions({ copies: focusedCopies }, focusedCopies, focusedTitle || context.url),
        );
    }
    if (focusKey)
      host
        .querySelector(
          `button[data-tab="${Number(focusKey.tab)}"][data-choice="${focusKey.choice}"]`,
        )
        ?.focus({ preventScroll: true });
  }
  function showMode() {
    const review = mode === 'review';
    if (!embedded)
      $('eyebrow').textContent = review ? 'TAB CLEANUP / FINAL REVIEW' : 'TAB CLEANUP / DUPLICATES';
    const subset = embedded && context.label !== 'All tabs';
    if (context?.url) {
      const scope = subset ? context.label : scopedWindowId != null ? 'this window' : 'all tabs';
      $('heading').textContent = focusedTitle || context.url;
      $('intro').textContent =
        `${localCopies.toLocaleString()} ${localCopies === 1 ? 'copy' : 'copies'} in ${scope}` +
        (outsideCopies ? ` · ${outsideCopies.toLocaleString()} elsewhere` : '');
      $('empty-heading').textContent = localCopies
        ? 'One copy remains.'
        : 'No copies left in this selection.';
      $('empty-copy').textContent = context.url;
    } else {
      $('heading').textContent = embedded
        ? subset
          ? 'Duplicates in ' + context.label
          : 'Duplicate pages'
        : review
          ? 'A last look before closing.'
          : 'Choose what stays.';
      $('intro').textContent = review
        ? 'Possible unsaved input and unchecked pages stay open by default. Every copy below has an explicit Keep or Close choice.'
        : 'Choose the copies to keep. You can undo a close for one minute.';
      $('empty-heading').textContent =
        selectionToken && review
          ? 'No tabs left to review.'
          : $('filter').value
            ? 'No matching duplicate groups.'
            : 'No repeated addresses.';
      $('empty-copy').textContent =
        selectionToken && review
          ? 'Any completed close can be undone below.'
          : $('filter').value
            ? 'Try another title or website.'
            : subset
              ? 'There are no repeated addresses left in this selection.'
              : "Each open page has its own address. You're all set.";
    }
    $('duplicates-tools').hidden = review || Boolean(context?.url);
    $('review-stats').hidden = Boolean(context?.url);
    $('explanation').hidden = Boolean(context?.url);
    $('dock-inner').hidden = Boolean(context?.url) && !groups.length;
    $('review-tools').hidden = !review;
    $('back').hidden = Boolean(selectionToken);
    $('explanation').textContent = review
      ? 'A quick check can spot changed form fields and editable documents, but cannot guarantee that an app has saved its work. No typed text is collected. Sleeping pages stay asleep.'
      : 'Same full address, including everything after ? and #. The newest copy, pinned tabs, active tabs, and audio stay open by default. Matching addresses can still contain different drafts.';
    if (review) {
      const unknown = report.rows.filter((tab) => tab.check.status === 'unknown');
      $('unchecked-label').hidden = !unknown.length;
      $('include-unchecked').checked =
        Boolean(unknown.length) && unknown.every((tab) => reviewed.has(tab.tabId));
      $('check-permission').hidden = !unknown.some((tab) =>
        tab.check.reason.includes('access has not been granted'),
      );
    }
    renderCards();
    syncSummary();
  }
  function applySnapshot(fresh) {
    data = fresh;
    applyTheme(data.settings.theme);
    context = getContext?.();
    if (embedded) {
      sourceId = context.sourceId;
      $('tab-load-state').textContent = loadStateLabel(data.openTabCount, data.unloadedTabCount);
    }
    scopedWindowId = embedded
      ? context.windowId
      : data.settings.currentWindow
        ? data.windowId
        : null;
    const scoped = (embedded ? context.tabs : data.tabs).filter(
      (tab) =>
        (scopedWindowId == null || tab.windowId === scopedWindowId) &&
        (!context?.url ||
          (tab.url === context.url && (!tab.pendingUrl || tab.pendingUrl === tab.url))),
    );
    if (embedded) host.classList.toggle('review-single-page', Boolean(context.url));
    if (context?.url) {
      focusedCopies = scoped;
      if (focusedUrl !== context.url) focusedTitle = undefined;
      focusedUrl = context.url;
      focusedTitle =
        pageTitle(scoped, focusedUrl) ||
        focusedTitle ||
        pageTitle(
          data.tabs.filter((t) => t.url === focusedUrl),
          focusedUrl,
        );
      localCopies = scoped.length;
      const scopedIds = new Set(scoped.map((tab) => tab.tabId));
      outsideCopies = data.tabs.filter(
        (tab) =>
          (scopedWindowId == null || tab.windowId === scopedWindowId) &&
          tab.url === focusedUrl &&
          !scopedIds.has(tab.tabId) &&
          (!tab.pendingUrl || tab.pendingUrl === tab.url),
      ).length;
    }
    const nextGroups = refreshDuplicateGroups(groups, scoped);
    closing = refreshClosures(groups, closing, nextGroups, sourceId, explicitlyMarked);
    for (const id of explicitlyMarked.keys()) if (!closing.has(id)) explicitlyMarked.delete(id);
    groups = nextGroups;
    if (!data.closeReviewVersion)
      message(
        'The new close checks need one extension reload. In Chrome’s Extensions page, reload Tab Navigator, then reopen this view. Nothing can close here until the checks are running.',
        true,
      );
  }
  async function loadSnapshot(mutation) {
    if (mutation && onRefresh) await onRefresh(mutation);
    applySnapshot(embedded ? getContext().data : await request('snapshot'));
  }
  async function refreshMetadata() {
    if (!data || busy || document.hidden) return;
    const version = ++metadataVersion,
      previousData = data,
      previousReport = report;
    try {
      const fresh = await request('snapshot');
      if (version !== metadataVersion || busy || data !== previousData || report !== previousReport)
        return;
      applySnapshot(fresh);
      if (report) {
        const live = new Map(fresh.tabs.map((tab) => [tab.tabId, tab]));
        report.rows = report.rows
          .filter((tab) => live.get(tab.tabId)?.url === tab.url)
          .map((tab) => ({ ...tab, ...live.get(tab.tabId), check: tab.check }));
        const remaining = new Set(report.rows.map((tab) => tab.tabId));
        for (const id of reviewed) if (!remaining.has(id)) reviewed.delete(id);
      }
      renderCards();
      syncSummary();
    } catch (error) {
      message(error.message, true);
    }
  }
  // Returning from Visit updates ages without polling or resetting user choices.
  if (!embedded) window.addEventListener('focus', refreshMetadata);
  function setBusy(value) {
    busy = value;
    onBusy?.(value);
  }
  async function closeDuplicateGroups(chosenGroups, targets) {
    if (busy || !data?.closeReviewVersion) return;
    const plan = targets
      ? duplicateClosePlan(
          chosenGroups,
          new Set(targets.map((tab) => tab.tabId)),
          new Map(targets.map((tab) => [tab.tabId, tab.url])),
        )
      : duplicateClosePlan(chosenGroups, closing, explicitlyMarked);
    if (!plan.length) return;
    if (
      data.closeReviewVersion < 2 &&
      plan.some((group) => group.closeAll || group.protectedIds?.length)
    ) {
      message('Reload Tab Navigator to activate these new close options. ', true);
      const link = el('a', '', 'Open Chrome’s Extensions page');
      link.href = 'chrome://extensions/?id=' + chrome.runtime.id;
      link.target = '_blank';
      link.rel = 'noopener';
      $('review-notice').append(link);
      return;
    }
    setBusy(true);
    syncSummary();
    try {
      const result = await request('close-duplicates', {
        groups: plan,
        windowId: scopedWindowId,
      });
      const { count, skipped, lifecycle, protected: protectedTabs } = result;
      for (const tab of protectedTabs || []) closing.delete(tab.tabId);
      await loadSnapshot(result);
      const states = [];
      if (lifecycle?.loaded)
        states.push(
          count === 1
            ? 'It was loaded'
            : `${lifecycle.loaded} ${lifecycle.loaded === 1 ? 'was' : 'were'} loaded`,
        );
      if (lifecycle?.unloaded)
        states.push(
          count === 1
            ? 'Chrome had already unloaded it'
            : `${lifecycle.unloaded} ${lifecycle.unloaded === 1 ? 'was' : 'were'} already unloaded`,
        );
      const detail = states.length ? ` ${states.join(' and ')}.` : '';
      const kept = skipped
        ? ` ${skipped} stayed open. ${protectedTabs?.[0]?.reason || 'Their tab or the copy to keep changed.'}`
        : '';
      message(`Closed ${count} ${count === 1 ? 'tab' : 'tabs'}.${detail}${kept}`);
    } catch (error) {
      message(error.message, true);
    } finally {
      setBusy(false);
      showMode();
    }
  }
  async function prepareReview(ids) {
    if (busy || !ids.length) return;
    setBusy(true);
    $('working').hidden = false;
    $('cards').hidden = true;
    syncSummary();
    selectedIds = ids;
    try {
      report = await request('prepare-close', { tabIds: ids });
      reviewed = new Set(
        report.rows.filter((tab) => tab.check.status === 'clear').map((tab) => tab.tabId),
      );
      mode = 'review';
      limit = 20;
      window.scrollTo(0, 0);
      message(
        report.rows.some((tab) => tab.check.status !== 'clear')
          ? 'Tabs that need your attention are marked KEEP. You can visit them to save your work, leave them open, or explicitly choose Close.'
          : 'Checks finished. Review the list below before confirming.',
      );
    } catch (error) {
      message(error.message, true);
    } finally {
      setBusy(false);
      $('working').hidden = true;
      $('cards').hidden = false;
      showMode();
    }
  }
  $('filter').addEventListener('input', () => {
    limit = 20;
    showMode();
  });
  $('show-more').addEventListener('click', () => {
    limit += 20;
    renderCards();
  });
  $('keep-all').addEventListener('click', () => {
    for (const group of visibleGroups())
      for (const tab of group.copies) {
        closing.delete(tab.tabId);
        explicitlyMarked.delete(tab.tabId);
      }
    showMode();
  });
  $('use-suggestions').addEventListener('click', () => {
    const visible = visibleGroups(),
      suggested = defaultClosures(visible, sourceId);
    for (const group of visible)
      for (const tab of group.copies) {
        explicitlyMarked.delete(tab.tabId);
        if (suggested.has(tab.tabId)) closing.add(tab.tabId);
        else closing.delete(tab.tabId);
      }
    showMode();
  });
  $('back').addEventListener('click', () => {
    mode = 'duplicates';
    limit = 20;
    message('');
    showMode();
  });
  $('include-unchecked').addEventListener('change', (event) => {
    for (const tab of report.rows)
      if (tab.check.status === 'unknown') {
        if (event.target.checked) reviewed.add(tab.tabId);
        else reviewed.delete(tab.tabId);
      }
    showMode();
  });
  $('check-permission').addEventListener('click', async () => {
    const origins = [
      ...new Set(
        report.rows
          .filter((tab) => /^https?:/.test(tab.url))
          .map((tab) => `${new URL(tab.url).origin}/*`),
      ),
    ];
    try {
      if (!origins.length || !(await chrome.permissions.request({ origins }))) {
        message('Website access was not granted. Unchecked tabs still stay open by default.');
        return;
      }
      await prepareReview(selectedIds);
    } catch (error) {
      message(error.message, true);
    }
  });
  $('primary').addEventListener('click', async () => {
    if (busy) return;
    if (mode !== 'review') {
      await closeDuplicateGroups(visibleGroups());
      return;
    }
    if (!report.token) {
      await prepareReview([...reviewed]);
      return;
    }
    const ids = [...reviewed];
    if (!ids.length) return;
    setBusy(true);
    syncSummary();
    try {
      const result = await request('close-tabs', {
        tabIds: ids,
        token: report.token,
        acknowledged: report.rows
          .filter((tab) => reviewed.has(tab.tabId) && tab.check.status !== 'clear')
          .map((tab) => tab.tabId),
      });
      await loadSnapshot(result);
      const live = new Set(data.tabs.map((tab) => tab.tabId));
      report.rows = report.rows.filter((tab) => live.has(tab.tabId));
      reviewed.clear();
      report.token = null;
      message(
        `${result.count} tabs closed.${result.skipped ? ` ${result.skipped} stayed open because their state changed or they need attention.` : ''} ${result.count ? 'Restore is available for one minute below or in search.' : 'Nothing was removed.'}`,
      );
    } catch (error) {
      report.token = null;
      message(error.message, true);
    } finally {
      setBusy(false);
      showMode();
    }
  });
  async function restoreBatch(id) {
    if (busy) return;
    setBusy(true);
    syncSummary();
    try {
      const result = await request('undo-close', { id });
      await loadSnapshot(result);
      mode = 'duplicates';
      message(
        `${result.count} ${result.count === 1 ? 'tab' : 'tabs'} reopened.${result.failed ? ` ${result.failed} could not reopen. Undo remains available.` : ''}${result.activationError ? ` ${result.activationError}` : ''}`,
      );
    } catch (error) {
      message(error.message, true);
    } finally {
      setBusy(false);
      showMode();
    }
  }
  try {
    await loadSnapshot();
    showMode();
    if (selectionToken) {
      const key = `review-request:${selectionToken}`,
        saved = (await chrome.storage.session.get(key))[key];
      if (!saved || Date.now() - saved.at > 600000)
        message('This selection expired. Reopen search and select the tabs again.', true);
      else if (data.closeReviewVersion) await prepareReview(saved.ids);
    }
  } catch (error) {
    message(error.message, true);
  }

  return {
    notice: message,
    refresh() {
      if (!embedded || busy) return;
      applySnapshot(getContext().data);
      showMode();
    },
    dispose() {
      undoBars.dispose();
      stopTotal?.();
      host.replaceChildren();
    },
  };
}

export async function mountDuplicateReview(host, options) {
  host.classList.add('review-page', 'review-embedded');
  return mountReview(host, options);
}

if (location.pathname === '/review.html') await mountReview(document.body);
