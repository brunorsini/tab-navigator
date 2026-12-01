import { displayUrl } from './search.js';
import { UNDO_DURATION, undoExpiry } from './undo-time.js';

function describe(batch) {
  const pages = batch.preview || [];
  const count = batch.count.toLocaleString();
  const quantity = batch.count === 1 ? '1 tab' : `${count} tabs`;
  const names = pages.map((page) => page.title || displayUrl(page.url) || 'Untitled tab');
  const subject = batch.count === 1 && names.length ? names[0] : quantity;
  const remaining = batch.count - names.length;
  const detail =
    batch.count === 1
      ? (pages[0]?.title && displayUrl(pages[0].url)) || ''
      : [
          ...names,
          ...(names.length && remaining > 0 ? [`+${remaining.toLocaleString()} more`] : []),
        ].join(' · ');
  const tooltip = pages
    .map((page) => [page.title, page.url].filter(Boolean).join('\n'))
    .join('\n\n');
  return { subject, detail, tooltip, quantity };
}

export function createUndoBars(
  container,
  {
    restore,
    document = container.ownerDocument,
    now = Date.now,
    schedule = setTimeout,
    cancel = clearTimeout,
  } = {},
) {
  const make = (tag, cls) => {
    const node = document.createElement(tag);
    node.className = cls;
    return node;
  };
  const latest = make('div', 'undo-latest');
  const history = make('div', 'undo-history');
  history.id = container.id ? container.id + '-history' : 'undo-history';
  history.setAttribute('role', 'group');
  history.setAttribute('aria-label', 'Earlier closes');
  const toggle = make('button', 'text-button undo-history-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-controls', history.id);
  const status = make('span', 'sr-only');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  container.append(latest, history, status);

  let batches = [],
    disabled = false,
    hidden = false,
    expanded = false,
    timer;
  let newest;
  const older = new Map();

  function makeRow(id) {
    const element = make('div', 'undo-bar undo-action');
    const copy = make('div', 'undo-copy');
    const heading = make('strong', 'undo-heading');
    const detail = make('span', 'undo-detail');
    const button = make('button', 'text-button undo-restore');
    button.type = 'button';
    button.addEventListener('click', () => {
      if (!disabled && batches.some((batch) => batch.id === id && undoExpiry(batch) > now()))
        restore(id);
    });
    const progress = make('span', 'undo-timer');
    progress.setAttribute('aria-hidden', 'true');
    copy.append(heading, detail);
    element.append(progress, copy, button);
    return { id, element, copy, heading, detail, button, progress };
  }
  function updateRow(row, batch, time) {
    const { subject, detail, tooltip, quantity } = describe(batch);
    const heading = `Closed ${subject}`;
    row.heading.textContent = heading;
    row.detail.textContent = detail;
    row.detail.hidden = !detail;
    row.copy.title = tooltip || heading;
    row.button.textContent = batch.count === 1 ? 'Restore' : `Restore ${quantity}`;
    row.button.setAttribute('aria-label', `Restore ${subject}${detail ? ` · ${detail}` : ''}`);
    row.button.title = tooltip || heading;
    // Keep the keyboard focus on Restore while its request is in flight.
    row.button.setAttribute('aria-disabled', String(disabled));
    const expires = undoExpiry(batch);
    if (row.expires !== expires) {
      if (row.expires != null) {
        const renewed = row.progress.cloneNode();
        row.progress.replaceWith(renewed);
        row.progress = renewed;
      }
      row.expires = expires;
      row.progress.style.animationDuration = `${UNDO_DURATION}ms`;
      row.progress.style.animationDelay = `${Math.min(0, expires - time - UNDO_DURATION)}ms`;
    }
  }

  function render() {
    cancel(timer);
    const time = now();
    // The journal appends closes in order. A retry can renew an older deadline.
    const live = hidden
      ? []
      : batches.filter((batch) => batch.count > 0 && undoExpiry(batch) > time);
    const last = live.at(-1);
    const active = document.activeElement;
    const hadFocus = active && container.contains(active);
    if (live.length < 2) expanded = false;
    if (newest?.id !== last?.id) {
      newest?.element.remove();
      newest = last && makeRow(last.id);
      if (newest) {
        newest.element.append(toggle);
        latest.append(newest.element);
      }
    }
    container.hidden = !last;
    if (last) {
      updateRow(newest, last, time);
      const announcement = [newest.heading.textContent, newest.detail.textContent]
        .filter(Boolean)
        .join('. ');
      if (status.textContent !== announcement) status.textContent = announcement;
    } else status.textContent = '';
    toggle.hidden = live.length < 2;
    const earlierCount = live.length - 1;
    if (!toggle.hidden) {
      toggle.textContent = expanded
        ? 'Hide earlier'
        : `${earlierCount.toLocaleString()} earlier ${earlierCount === 1 ? 'close' : 'closes'}`;
    }
    toggle.setAttribute('aria-expanded', String(expanded));
    history.hidden = !expanded;
    const previous = expanded ? live.slice(0, -1) : [];
    const visibleIds = new Set(previous.map((batch) => batch.id));
    for (const [id, row] of older) {
      if (!visibleIds.has(id)) {
        row.element.remove();
        older.delete(id);
      }
    }
    for (const batch of previous) {
      let row = older.get(batch.id);
      if (!row) {
        row = makeRow(batch.id);
        older.set(batch.id, row);
        history.prepend(row.element);
      }
      updateRow(row, batch, time);
    }
    if (
      hadFocus &&
      (active !== document.activeElement ||
        !container.contains(active) ||
        active.hidden ||
        container.hidden)
    ) {
      const target = container.hidden
        ? document.querySelector('input[type="search"]')
        : !toggle.hidden
          ? toggle
          : newest.button;
      target?.focus({ preventScroll: true });
    }
    if (live.length)
      timer = schedule(render, Math.max(1, Math.min(...live.map(undoExpiry)) - time + 1));
  }
  toggle.addEventListener('click', () => {
    expanded = !expanded;
    render();
  });
  container.addEventListener('keydown', (event) => {
    if (expanded && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      expanded = false;
      render();
      toggle.focus({ preventScroll: true });
    }
  });
  return {
    set(value, options = {}) {
      batches = value || [];
      disabled = Boolean(options.disabled);
      hidden = Boolean(options.hidden);
      render();
    },
    dispose() {
      cancel(timer);
    },
  };
}
