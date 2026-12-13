import { mountDuplicateReview } from './review.js';
import { rollingCount } from './review-total.js';
import { request, applyTheme } from './lib/client.js';
import { suggestedDuplicateGroups } from './lib/duplicates.js';
import {
  candidates,
  starterPath,
  languageOptions,
  libraryLocation,
  libraryName,
  folderPaths,
  suggestFolders,
  pathKey,
  validPath,
} from './lib/organizer.js';
import {
  eligibleMapTabs,
  isGoogleDomain,
  mapGroups,
  duplicateCopyCounts,
  duplicateSummary,
} from './lib/organizer-map.js';
import { domainOf } from './lib/result-view.js';
import { renderTabMap, mapColor } from './lib/organizer-chart.js';
import { createUndoBars } from './lib/undo-bars.js';
import { recency } from './lib/recency.js';

const $ = (id) => document.getElementById(id);
const rollScoped = rollingCount($('scope-tab-count'));
const rollTotal = rollingCount($('open-tab-total'));
let tabs = [],
  pages = [],
  availability = 'unavailable',
  controller,
  busy = false,
  editTarget;
const status = (text) => {
  $('status').textContent = text;
};
function node(tag, value) {
  const el = document.createElement(tag);
  el.textContent = value;
  return el;
}
let mode = 'topic',
  legendLimit = 8,
  windowId,
  undoBatches = [];
const scopes = [];
let copyCounts = new Map();
let scopeCloseGroups = [];
let rangeAnchorUrl;
const pageLimits = new Map();
const undo = createUndoBars($('organizer-undo'), { restore });
const quantity = (n, singular, plural = singular + 's') =>
  n.toLocaleString() + ' ' + (n === 1 ? singular : plural);
const tabCount = (entries) => entries.reduce((count, page) => count + page.ids.length, 0);
const currentScope = () => scopes.at(-1);
function scopedTabs() {
  const scope = currentScope();
  return scope ? tabs.filter((t) => scope.targets.get(t.tabId) === t.url) : tabs;
}
function controls() {
  const selected = pages.filter((p) => p.selected);
  const n = tabCount(selected);
  $('suggest').disabled = busy || !n || availability === 'unavailable';
  $('suggest').textContent =
    availability === 'downloadable' ? 'Download model and suggest folders' : 'Suggest folders';
  const selectionLabel = quantity(n, 'tab') + ' selected';
  if ($('selection').textContent !== selectionLabel) $('selection').textContent = selectionLabel;
  $('save').disabled = $('archive').disabled = $('close-only').disabled = busy || !n;
  $('select-all').disabled = busy || selected.length === pages.length;
  $('clear-selection').disabled = busy || !n;
  for (const id of ['map-modes', 'map-scope-actions', 'map', 'map-legend', 'map-peek', 'tree'])
    $(id).inert = busy;
  $('more-groups').disabled = busy;
  $('organize-views').inert = busy || reviewBusy;
  $('map-breadcrumb').inert = busy || reviewBusy;
  $('review-scope-duplicates').disabled = busy;
  $('close-scope-duplicates').disabled = busy || !scopeCloseGroups.length;
}
$('review-scope-duplicates').onclick = () => openDuplicateView();
$('close-scope-duplicates').onclick = closeExtraCopies;
$('select-all').onclick = () => selectAllPages(true);
$('clear-selection').onclick = () => selectAllPages(false);
function selectAllPages(select) {
  rangeAnchorUrl = undefined;
  for (const page of pages) page.selected = select;
  for (const box of $('tree').querySelectorAll('.page input[type="checkbox"]'))
    box.checked = select;
  controls();
}
function tabActions(entries, label, count) {
  const actions = node('span', '');
  actions.className = 'tab-actions';
  for (const action of ['bookmark', 'close']) {
    const close = action === 'close';
    const verb = close ? (count > 1 ? 'Close all' : 'Close') : 'Bookmark';
    const button = node('button', close ? verb : 'Bookmark…');
    if (close && count > 1) button.append(' ' + count.toLocaleString());
    button.type = 'button';
    button.dataset.tabAction = action;
    const description = verb + ' ' + quantity(count, 'tab') + ' · ' + label;
    button.setAttribute('aria-label', description);
    button.title = description;
    button.addEventListener('click', (event) => {
      event.preventDefault(); // Folder actions must not toggle their disclosure.
      event.stopPropagation();
      if (!busy) runTabAction(action, entries, label);
    });
    actions.append(button);
  }
  return actions;
}
let previewGroup, previewScope, previewMode;
function previewSlice(group) {
  // Keep a focused action pointed at the same tabs while the pointer moves.
  if (group && !$('map-peek').contains(document.activeElement)) peek(group);
}
function peek(group) {
  const panel = $('map-peek');
  const focusedAction =
    panel.contains(document.activeElement) && document.activeElement.dataset.tabAction;
  previewGroup = group;
  previewScope = currentScope();
  previewMode = mode;
  if (!group) {
    panel.replaceChildren(
      node('strong', 'Explore a slice'),
      node('p', 'Hover to see its tabs. Click to open that selection.'),
    );
    if (focusedAction) $('scope-location').focus({ preventScroll: true });
    return;
  }
  const { tabs: items, label } = group;
  const titles = [...new Set(items.map((t) => t.title || t.url))].slice(0, 3);
  const { extra, outside } = duplicateSummary(items, copyCounts);
  const copies = extra
    ? quantity(extra, 'duplicated tab', 'duplicated tabs')
    : outside
      ? quantity(outside, 'copy elsewhere', 'copies elsewhere')
      : '';
  panel.replaceChildren(
    node('strong', [label, quantity(items.length, 'tab'), copies].filter(Boolean).join(' · ')),
    tabActions(items, label, items.length),
    ...titles.map((t) => node('span', t)),
  );
  if (focusedAction)
    panel.querySelector(`[data-tab-action="${focusedAction}"]`).focus({ preventScroll: true });
}
function buildPages(subset, previous = []) {
  const prior = new Map(previous.map((p) => [p.url, p]));
  const destinations = new Map();
  for (const topic of mapGroups(subset, 'topic'))
    for (const site of topic.children)
      for (const tab of site.tabs) destinations.set(tab.url, [topic.label, site.label]);
  pages = candidates(subset, 0);
  if (rangeAnchorUrl && !pages.some((page) => page.url === rangeAnchorUrl))
    rangeAnchorUrl = undefined;
  for (const p of pages) {
    const old = prior.get(p.url);
    if (old) {
      p.path = old.path;
      p.selected = old.selected;
    } else if (['Needs review', 'Other products'].includes(p.path.at(-1))) {
      const path = destinations.get(p.url);
      if (validPath(path)) p.path = path;
    }
  }
}
function selectGroup(group) {
  if (busy || !group.tabs.length) return;
  const scope = currentScope();
  const targets = new Map(group.tabs.map((t) => [t.tabId, t.url]));
  const last = group.key.split('/').at(-1);
  const googleSite = last.startsWith('domain:') && isGoogleDomain(last.slice(7));
  const opensGoogleSite = googleSite && !scopes.some((frame) => frame.googleSite);
  const opensService = scope?.googleSite && last.startsWith('service:');
  // An equally sized site or service can still reveal a new breakdown.
  if (scope && targets.size === scopedTabs().length && !opensGoogleSite && !opensService) {
    $('count').focus({ preventScroll: true });
    $('preview').scrollIntoView({ block: 'start' });
    return;
  }
  rememberView();
  scopes.push({
    id: crypto.randomUUID(),
    label: group.label,
    targets,
    previousMode: mode,
    googleSite,
  });
  mode = googleSite
    ? 'service'
    : last.startsWith('age:')
      ? 'topic'
      : last.startsWith('topic:')
        ? 'domain'
        : 'age';
  showScope();
  storeView(false);
}
$('back-to-all').onclick = () => back(0);
function back(depth) {
  if (busy || reviewBusy || depth === scopes.length) return;
  rememberView();
  mode = scopes[depth].previousMode;
  scopes.length = depth;
  reviewAddress = null;
  showScope();
  storeView(false);
  if (workspaceView === 'duplicates') void showWorkspace();
}
function showScope() {
  rangeAnchorUrl = undefined;
  legendLimit = 8;
  pageLimits.clear();
  $('tree').replaceChildren();
  status('');
  buildPages(currentScope() ? scopedTabs() : [], currentScope()?.pages);
  drawMap();
  render();
  window.scrollTo(0, 0);
  $('scope-location').focus({ preventScroll: true });
}
function drawMap() {
  const subset = scopedTabs();
  const scope = currentScope();
  const scopeActions = $('map-scope-actions');
  scopeActions.replaceChildren(
    ...(subset.length
      ? [tabActions(subset, scope?.label || 'All mapped tabs', subset.length)]
      : []),
  );
  document.querySelector('.map-panel').classList.toggle('scoped', Boolean(scope));
  $('map-description').hidden = Boolean(scope);
  const parents = $('scope-parents');
  // Keep focused ancestor links mounted when a live tab count or chart lens changes.
  if (parents.dataset.scopeId !== (scope?.id || '')) {
    parents.dataset.scopeId = scope?.id || '';
    parents.replaceChildren();
    for (const [index, ancestor] of scopes.slice(0, -1).entries()) {
      const link = node('button', ancestor.label);
      link.type = 'button';
      link.onclick = () => back(index + 1);
      const divider = node('span', '›');
      divider.setAttribute('aria-hidden', 'true');
      parents.append(link, divider);
    }
    parents.hidden = !parents.childElementCount;
    $('scope-location').textContent = scope?.label || 'All tabs';
    $('scope-location').title = scope?.label || '';
    $('back-to-all').hidden = !scope;
  }
  updateWorkspaceNav();
  const groups = mapGroups(subset, mode);
  for (const button of $('map-modes').children) {
    button.hidden = button.dataset.mode === 'service' && !scope?.googleSite;
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  $('legend-title').textContent = {
    topic: 'Topics',
    domain: 'Sites',
    age: 'Last used',
    service: 'Google services',
  }[mode];
  $('preview').hidden = !scope;
  renderTabMap($('map'), groups, {
    onSelect: selectGroup,
    // Leave the last preview in place so its actions remain reachable when
    // the pointer or keyboard focus moves from the chart into the sidebar.
    onPreview: previewSlice,
    total: subset.length,
    label: scope?.label || 'Open tabs',
  });
  const legend = $('map-legend');
  legend.replaceChildren();
  for (const [i, group] of groups.slice(0, legendLimit).entries()) {
    const row = node('div', '');
    row.className = 'legend-row';
    row.dataset.groupKey = group.key;
    const button = node('button', '');
    button.className = 'legend-drill';
    const dot = node('i', '');
    dot.style.backgroundColor = mapColor(group, i);
    const name = node('span', group.label);
    const { extra, outside } = duplicateSummary(group.tabs, copyCounts);
    if (extra || outside) {
      const hint = node(
        'small',
        extra ? quantity(extra, 'duplicated tab', 'duplicated tabs') : 'Copies elsewhere',
      );
      hint.className = 'legend-copies';
      name.append(hint);
    }
    button.append(dot, name, node('b', group.tabs.length.toLocaleString()));
    button.onclick = () => selectGroup(group);
    button.onpointerenter = button.onfocus = () => previewSlice(group);
    row.append(button, tabActions(group.tabs, group.label, group.tabs.length));
    legend.append(row);
  }
  const more = groups.length - legendLimit;
  $('more-groups').hidden = more <= 0;
  $('more-groups').textContent = 'Show more (' + Math.max(0, more).toLocaleString() + ')';
  if (!subset.length)
    legend.append(
      node('p', scope ? 'No tabs left in this selection.' : 'No unpinned web tabs to organize.'),
    );
  if (previewGroup && previewScope === scope && previewMode === mode) {
    // A refresh must never widen a preview to newly opened tabs — or to all
    // mapped tabs if the last member of the preview has disappeared.
    const original = new Map(previewGroup.tabs.map((tab) => [tab.tabId, tab.url]));
    const surviving = subset.filter((tab) => original.get(tab.tabId) === tab.url);
    peek(surviving.length ? { ...previewGroup, tabs: surviving } : null);
  } else peek(null);
}
$('more-groups').onclick = () => {
  legendLimit += 12;
  drawMap();
};
$('map-modes').onclick = (e) => {
  const lens = e.target.closest('[data-mode]')?.dataset.mode;
  if (!lens || busy || lens === mode) return;
  mode = lens;
  legendLimit = 8;
  drawMap();
  storeView(true);
};
function edit(label, path, apply) {
  editTarget = apply;
  $('edit-title').textContent = label;
  $('path').value = path.join(' / ');
  $('path').setCustomValidity('');
  $('paths').replaceChildren(
    ...[...new Set(pages.map((p) => p.path.join(' / ')))].sort().map((s) => new Option(s, s)),
  );
  $('edit').showModal();
  $('path').select();
}
$('cancel-edit').onclick = () => $('edit').close();
$('path').oninput = () => $('path').setCustomValidity('');
$('edit').querySelector('form').onsubmit = (e) => {
  e.preventDefault();
  const path = $('path')
    .value.split('/')
    .map((s) => s.trim());
  if (!validPath(path)) {
    $('path').setCustomValidity('Choose one to three folder names, each up to 60 characters.');
    $('path').reportValidity();
    return;
  }
  const problem = editTarget(path);
  if (typeof problem === 'string') {
    $('path').setCustomValidity(problem);
    $('path').reportValidity();
    return;
  }
  $('edit').close();
  render();
};
function editButton(label, fn) {
  const b = node('button', label);
  b.className = 'edit';
  b.onclick = (e) => {
    e.preventDefault();
    fn();
  };
  return b;
}
function visitButton(tabId, url, name) {
  const button = editButton('Visit ↗', async () => {
    try {
      await request('visit-tab', { tabId, url });
    } catch (error) {
      status(error.message);
    }
  });
  button.setAttribute('aria-label', 'Visit ' + name);
  return button;
}
function render() {
  const closed = new Set(
    [...$('tree').querySelectorAll('details:not([open])')].map((el) => el.dataset.path),
  );
  const expandedPages = new Set(
    [...$('tree').querySelectorAll('[data-expand-copies][aria-expanded="true"]')].map(
      (button) => button.dataset.expandCopies,
    ),
  );
  const scopedById = new Map(scopedTabs().map((tab) => [tab.tabId, tab]));
  const windowIds = [...new Set((latestSnapshot?.tabs || []).map((tab) => tab.windowId))];
  const root = { children: new Map(), pages: [] };
  const pageBoxes = new Map();
  function selectPage(page, extend) {
    const box = pageBoxes.get(page);
    if (extend && rangeAnchorUrl) {
      // The folder tree determines the displayed order. Folded and unshown rows are skipped.
      const visible = [...pageBoxes.keys()].filter(
        (p) => !pageBoxes.get(p).closest('details:not([open])'),
      );
      const start = visible.findIndex((p) => p.url === rangeAnchorUrl);
      const end = visible.indexOf(page);
      if (start !== -1 && end !== -1) {
        const checked = visible[start].selected;
        for (const p of visible.slice(Math.min(start, end), Math.max(start, end) + 1)) {
          p.selected = checked;
          pageBoxes.get(p).checked = checked;
        }
        controls();
        return;
      }
    }
    rangeAnchorUrl = page.url;
    page.selected = box.checked;
    controls();
  }
  // Some sites prepend unread counts to otherwise identical titles. Show
  // their distinguishing addresses without merging separate pages.
  const titleKey = (page) =>
    page.title
      .replace(/^\(\d+\)\s*/, '')
      .trim()
      .toLowerCase();
  const seenTitles = new Set(),
    sharedTitles = new Set();
  for (const page of pages) {
    const title = titleKey(page);
    if (seenTitles.has(title)) sharedTitles.add(title);
    seenTitles.add(title);
    let branch = root;
    for (const name of page.path) {
      const key = pathKey([name]);
      if (!branch.children.has(key))
        branch.children.set(key, {
          name,
          children: new Map(),
          pages: [],
          subtree: [],
          repeated: 0,
        });
      branch = branch.children.get(key);
      branch.subtree.push(page);
      if (copyCounts.has(page.url)) branch.repeated++;
    }
    branch.pages.push(page);
  }
  function draw(parent, branch, path) {
    for (const child of [...branch.children.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const next = [...path, child.name],
        key = pathKey(next),
        el = node('details', '');
      el.dataset.path = key;
      el.open = !closed.has(key);
      const sum = node('summary', ''),
        line = node('span', child.name);
      const count = tabCount(child.subtree);
      line.append(node('small', quantity(count, 'tab')));
      if (child.repeated) {
        const hint = node('small', quantity(child.repeated, 'repeated page'));
        hint.className = 'folder-copies';
        line.append(hint);
      }
      line.append(
        editButton('Rename', () =>
          edit('Rename or move this folder', next, (dest) => {
            const affected = pages.filter((p) => pathKey(p.path.slice(0, next.length)) === key);
            if (affected.some((p) => dest.length + p.path.length - next.length > 3))
              return 'This move would put a subfolder more than three levels deep.';
            for (const p of affected) p.path = [...dest, ...p.path.slice(next.length)];
          }),
        ),
      );
      const actions = tabActions(child.subtree, next.join(' / '), count);
      sum.append(line, actions);
      el.append(sum);
      draw(el, child, next);
      parent.append(el);
    }
    const folder = pathKey(path);
    const limit = pageLimits.get(folder) || 35;
    for (const p of branch.pages.slice(0, limit)) {
      const row = node('div', '');
      row.className = 'page';
      const label = node('label', ''),
        box = node('input', '');
      box.type = 'checkbox';
      box.checked = p.selected;
      pageBoxes.set(p, box);
      box.onclick = (event) => selectPage(p, event.shiftKey);
      const title = node('span', p.title);
      const copies = copyCounts.get(p.url);
      const showAddress = copies || sharedTitles.has(titleKey(p));
      const address = node('small', showAddress ? p.url : new URL(p.url).hostname);
      address.title = p.url;
      address.className = 'page-address';
      title.append(address);
      label.append(box, title);
      row.append(label);
      if (copies) {
        row.dataset.duplicate = '';
        const local = p.ids.length,
          outside = copies - local;
        const badge = node(local > 1 ? 'button' : 'span', quantity(copies, 'copy', 'copies'));
        badge.className = 'copy-badge';
        const counts = outside ? local + ' here · ' + outside + ' elsewhere' : '';
        if (counts) badge.append(node('small', counts));
        if (local > 1) {
          badge.type = 'button';
          badge.setAttribute(
            'aria-label',
            'Review duplicates of ' +
              p.title +
              ', ' +
              quantity(local, 'copy', 'copies') +
              ' in this selection',
          );
          badge.onclick = () => openDuplicateView(p.url);
        }
        badge.title = [
          quantity(copies, 'open copy', 'open copies') + ' of this address',
          counts,
          p.url,
        ]
          .filter(Boolean)
          .join('\n');
        row.append(badge);
      }
      let copyList;
      const tools = node('div', '');
      tools.className = 'page-tools';
      if (p.ids.length > 1) {
        copyList = node('div', '');
        copyList.className = 'page-copies';
        copyList.id = 'page-copies-' + p.ids[0];
        const toggle = node('button', '');
        toggle.className = 'edit copy-disclosure';
        toggle.type = 'button';
        toggle.dataset.expandCopies = p.url;
        toggle.setAttribute('aria-controls', copyList.id);
        function showCopies(expanded) {
          toggle.setAttribute('aria-expanded', String(expanded));
          toggle.textContent = (expanded ? 'Hide ' : 'Show ') + quantity(p.ids.length, 'tab');
          copyList.hidden = !expanded;
          if (!expanded || copyList.childElementCount) return;
          for (const id of p.ids) {
            const tab = scopedById.get(id);
            if (!tab || tab.url !== p.url) continue;
            const item = node('div', '');
            item.className = 'individual-copy';
            item.dataset.tabId = id;
            const location =
              'Window ' + (windowIds.indexOf(tab.windowId) + 1) + ' · Tab ' + (tab.index + 1);
            const info = node('div', location);
            const when = recency(tab.lastAccessed);
            const usage = node(
              'small',
              [
                tab.title !== p.title ? tab.title : '',
                tab.active ? 'Active' : '',
                tab.audible ? 'Playing audio' : '',
                when.tone === 'unknown' ? '' : 'Used ' + when.label,
              ]
                .filter(Boolean)
                .join(' · '),
            );
            usage.title = when.title;
            info.append(usage);
            const name = (tab.title || p.title) + ' · ' + location;
            const one = { ...p, title: tab.title || p.title, ids: [id] };
            item.append(info, visitButton(id, p.url, name), tabActions([one], name, 1));
            copyList.append(item);
          }
        }
        toggle.onclick = () => showCopies(copyList.hidden);
        showCopies(expandedPages.has(p.url));
        tools.append(toggle);
      } else tools.append(visitButton(p.ids[0], p.url, p.title));
      tools.append(
        editButton('Move', () =>
          edit('Move bookmark', p.path, (path) => {
            p.path = path;
          }),
        ),
        tabActions([p], p.title, p.ids.length),
      );
      row.append(tools);
      parent.append(row);
      if (copyList) parent.append(copyList);
    }
    if (branch.pages.length > limit) {
      const more = editButton(
        'Show more pages (' + (branch.pages.length - limit).toLocaleString() + ')',
        () => {
          pageLimits.set(folder, limit + 35);
          render();
        },
      );
      parent.append(more);
    }
  }
  const frag = document.createDocumentFragment();
  draw(frag, root, []);
  $('tree').replaceChildren(frag);
  const subset = currentScope() ? scopedTabs() : [];
  const { extra, repeated, outside } = duplicateSummary(subset, copyCounts);
  scopeCloseGroups = suggestedDuplicateGroups(subset, sourceId).filter(
    (group) => group.closeIds.length,
  );
  const closable = scopeCloseGroups.reduce((sum, group) => sum + group.closeIds.length, 0);
  $('close-scope-duplicates').hidden = !closable;
  $('close-scope-duplicates').textContent =
    'Close ' + quantity(closable, 'duplicated tab', 'duplicated tabs');
  const held = extra - closable;
  $('in-use-extras').hidden = !held;
  $('in-use-extras').textContent =
    quantity(held, 'duplicated tab', 'duplicated tabs') +
    (held === 1 ? ' is' : ' are') +
    ' in use and will stay open.';
  $('count').textContent =
    quantity(tabCount(pages), 'tab') +
    (extra ? ' · ' + quantity(pages.length, 'distinct address', 'distinct addresses') : '');
  $('scope-duplicates').hidden = !extra && !outside;
  $('review-scope-duplicates').hidden = !extra;
  const elsewhere = quantity(outside, 'matching tab', 'matching tabs') + ' outside this selection';
  $('duplicate-summary').textContent = extra
    ? quantity(extra, 'duplicated tab', 'duplicated tabs') +
      ' across ' +
      quantity(repeated, 'repeated page')
    : elsewhere;
  $('outside-copies').hidden = !extra || !outside;
  $('outside-copies').textContent = elsewhere;
  controls();
}
$('stop').onclick = () => controller?.abort();
$('suggest').onclick = async () => {
  if (busy) return;
  busy = true;
  controls();
  controller = new AbortController();
  $('stop').hidden = false;
  $('lookout').hidden = false;
  try {
    // Start creation in the click handler, while Chrome still has user activation.
    const selectedPages = pages.filter((page) => page.selected);
    const next = await suggestFolders(
      globalThis.LanguageModel,
      selectedPages,
      knownFolders,
      controller.signal,
      status,
    );
    selectedPages.forEach((page, i) => {
      page.path = next[i];
    });
    status('On-device suggestions are ready. Review the folders before saving.');
    availability = 'available';
    $('model').textContent = 'Chrome’s on-device model is ready.';
  } catch (e) {
    status(
      controller.signal.aborted
        ? 'Suggestions canceled. Your preview is intact.'
        : 'Chrome could not finish suggestions. You can edit and save the current folders. ' +
            e.message,
    );
  } finally {
    controller = null;
    busy = false;
    $('stop').hidden = true;
    $('lookout').hidden = true;
    render();
    resumeUpdates();
  }
};
let knownFolders = [];
let windowTabs = [],
  latestSnapshot;
const viewFromUrl = () =>
  new URL(location.href).searchParams.get('view') === 'duplicates' ? 'duplicates' : 'map';
const sourceId = Number(new URL(location.href).searchParams.get('from')) || undefined;
let workspaceView = viewFromUrl(),
  reviewAddress = null,
  reviewer,
  reviewBusy = false;
let refreshRevision = 0,
  refreshTimer,
  refreshNeeded = false,
  pendingHistory = false;
const visitedScopes = new Map();
function duplicateContext() {
  return {
    data: latestSnapshot,
    tabs: currentScope() ? scopedTabs() : windowTabs,
    windowId: windowId ?? null,
    label: currentScope()?.label || 'All tabs',
    url: reviewAddress,
    sourceId,
  };
}
function updateWorkspaceNav() {
  const isReview = workspaceView === 'duplicates';
  const members = duplicateContext().tabs;
  const total = latestSnapshot?.openTabCount;
  if (Number.isInteger(total)) {
    const scoped = Boolean(currentScope()) || windowId != null;
    const local = currentScope() || isReview ? members.length : tabs.length;
    const globalLabel = quantity(total, 'open tab');
    const countLabel = scoped ? local.toLocaleString() + ' of ' + globalLabel : globalLabel;
    $('scope-counter').setAttribute('aria-label', countLabel);
    $('scope-tab-count').hidden = $('scope-count-of').hidden = !scoped;
    if (scoped) rollScoped(local, quantity(local, 'tab') + ' in this group');
    rollTotal(total, globalLabel);
    $('scope-count-unit').textContent = total === 1 ? 'open tab' : 'open tabs';
  }
  $('view-map').setAttribute('aria-pressed', String(!isReview));
  $('view-duplicates').setAttribute('aria-pressed', String(isReview));
  const { extra } = duplicateSummary(members, copyCounts);
  const count = quantity(extra, 'duplicated tab', 'duplicated tabs');
  $('view-extra-count').textContent = extra.toLocaleString();
  $('view-extra-count').hidden = !extra;
  $('view-duplicates').setAttribute('aria-label', 'Duplicates, ' + count);
  $('view-duplicates').title =
    count + (currentScope() ? ' in ' + currentScope().label : ' across this workspace');
}
function remapRestored(result) {
  // Chrome gives reopened copies new IDs. Remap only the exact originals.
  if (!result?.restoredTabs?.length) return;
  const frames = new Set([...visitedScopes.values(), ...scopes]);
  for (const { originalId, restoredId, url } of result.restoredTabs) {
    for (const scope of frames) {
      if (scope.targets.get(originalId) !== url) continue;
      scope.targets.delete(originalId);
      scope.targets.set(restoredId, url);
    }
  }
}
function rememberView() {
  if (currentScope()) currentScope().pages = pages;
  storeView(true);
}
function storeView(replace, top = window.scrollY) {
  // Keep the tab IDs paired with their original addresses on reload and Back.
  // The address bar itself only carries the public-facing view name.
  const trail = scopes.map(({ id, label, targets, previousMode, googleSite }) => ({
    id,
    label,
    targets: [...targets],
    previousMode,
    googleSite,
  }));
  for (const scope of scopes) visitedScopes.set(scope.id, scope);
  const url = new URL(location.href);
  if (workspaceView === 'duplicates') url.searchParams.set('view', 'duplicates');
  else url.searchParams.delete('view');
  const state = { trail, mode, address: reviewAddress, top };
  if (replace) history.replaceState(state, '', url);
  else history.pushState(state, '', url);
}
function restoreViewState() {
  const state = history.state;
  const trail = state?.trail || [];
  scopes.splice(
    0,
    scopes.length,
    ...trail.map((frame) => {
      const visited = visitedScopes.get(frame.id);
      if (visited) return visited;
      // Older history entries stored only the display name and original targets.
      const googleSite =
        frame.googleSite ??
        (isGoogleDomain(frame.label) &&
          frame.targets.length > 0 &&
          frame.targets.every(([, url]) => domainOf(url) === frame.label));
      return { ...frame, googleSite, targets: new Map(frame.targets) };
    }),
  );
  mode = state?.mode || 'topic';
  workspaceView = viewFromUrl();
  reviewAddress = state?.address || null;
}
async function showWorkspace() {
  reviewer?.dispose();
  reviewer = undefined;
  const isReview = workspaceView === 'duplicates';
  $('map-view').hidden = isReview;
  $('duplicate-view').hidden = !isReview;
  updateWorkspaceNav();
  if (!isReview || !latestSnapshot) return;
  reviewer = await mountDuplicateReview($('duplicate-view'), {
    getContext: duplicateContext,
    onTabAction: runTabAction,
    onRefresh: async (result) => {
      remapRestored(result);
      await refresh();
      if (!pendingHistory) storeView(true);
    },
    onBusy: (value) => {
      reviewBusy = value;
      controls();
      if (!value) resumeUpdates();
    },
  });
}
function navigate(view, url) {
  if (busy || reviewBusy || !latestSnapshot || (view === workspaceView && url === reviewAddress))
    return;
  rememberView();
  workspaceView = view;
  rangeAnchorUrl = undefined;
  reviewAddress = url;
  storeView(false, 0);
  void showWorkspace();
  window.scrollTo(0, 0);
  $(view === 'map' ? 'view-map' : 'view-duplicates').focus({ preventScroll: true });
}
function openDuplicateView(url = null) {
  navigate('duplicates', url);
}
$('view-duplicates').onclick = () => openDuplicateView();
$('view-map').onclick = () => navigate('map', null);
function applyHistoryView() {
  rangeAnchorUrl = undefined;
  if (currentScope()) currentScope().pages = pages;
  restoreViewState();
  buildPages(currentScope() ? scopedTabs() : [], currentScope()?.pages);
  drawMap();
  render();
  void showWorkspace();
  if (document.activeElement === document.body || !document.activeElement?.checkVisibility())
    $('scope-location').focus({ preventScroll: true });
  window.scrollTo(0, history.state?.top || 0);
}
window.addEventListener('popstate', () => {
  if (busy || reviewBusy) {
    pendingHistory = true;
    if ($('bookmark-destination').open) $('bookmark-destination').close('cancel');
    return;
  }
  applyHistoryView();
});
async function refresh() {
  const revision = ++refreshRevision;
  const data = await request('snapshot');
  if (revision !== refreshRevision) return;
  latestSnapshot = data;
  applyTheme(data.settings.theme);
  if (data.settings.currentWindow && windowId == null)
    windowId = (await chrome.windows.getCurrent()).id;
  if (!data.settings.currentWindow) windowId = undefined;
  windowTabs = data.tabs.filter((t) => windowId == null || t.windowId === windowId);
  tabs = eligibleMapTabs(windowTabs);
  copyCounts = duplicateCopyCounts(windowTabs);
  undoBatches = data.undo;
  undo.set(undoBatches, { disabled: busy });
  buildPages(currentScope() ? scopedTabs() : [], pages.length ? pages : currentScope()?.pages);
  drawMap();
  render();
}
function resumeUpdates() {
  if (pendingHistory && !busy && !reviewBusy) {
    pendingHistory = false;
    applyHistoryView();
  }
  if (refreshNeeded) scheduleRefresh();
}
function scheduleRefresh() {
  refreshNeeded = true;
  clearTimeout(refreshTimer);
  if (document.hidden || busy || reviewBusy) return;
  refreshTimer = setTimeout(async () => {
    if (document.hidden || busy || reviewBusy) return;
    refreshNeeded = false;
    try {
      await refresh();
      reviewer?.refresh();
    } catch (error) {
      status(error.message);
    }
  }, 140);
}
function setBusy(value) {
  busy = value;
  $('duplicate-view').inert = value;
  controls();
  undo.set(undoBatches, { disabled: busy });
  if (!value) resumeUpdates();
}
async function restore(id) {
  if (busy) return;
  setBusy(true);
  try {
    const result = await request('undo-close', { id, activate: false });
    remapRestored(result);
    await refresh();
    if (!pendingHistory) storeView(true);
    status(
      [
        quantity(result.count, 'tab') + ' restored.',
        result.failed ? quantity(result.failed, 'tab') + ' could not be restored.' : '',
        result.activationError,
      ]
        .filter(Boolean)
        .join(' '),
    );
  } catch (e) {
    status(e.message);
  } finally {
    setBusy(false);
    if (workspaceView === 'map' && document.activeElement === document.body)
      $('scope-location').focus({ preventScroll: true });
  }
}
async function closeExtraCopies() {
  if (busy || workspaceView !== 'map' || !currentScope() || !scopeCloseGroups.length) return;
  const groups = scopeCloseGroups.map(({ url, keepIds, closeIds }) => ({ url, keepIds, closeIds }));
  setBusy(true);
  status('Closing duplicated tabs…');
  try {
    const result = await request('close-duplicates', { groups, windowId, unpinnedScope: true });
    await refresh();
    const skipped = result.skipped
      ? quantity(result.skipped, 'copy', 'copies') +
        ' stayed open. ' +
        (result.protected?.[0]?.reason || '')
      : '';
    status(skipped.trim());
    if (result.count && !pendingHistory) {
      $('organizer-undo')
        .querySelector('.undo-latest .undo-restore')
        ?.focus({ preventScroll: true });
    }
  } catch (e) {
    status(e.message);
  } finally {
    setBusy(false);
  }
}
const folderDialog = $('bookmark-destination');
const destinationSelect = $('destination-folder');
let lastFolder = 'library';
$('destination-cancel').onclick = () => folderDialog.close('cancel');
function updateDestination() {
  const library = destinationSelect.value === 'library';
  $('destination-new-label').hidden = library;
  $('destination-note').textContent = library
    ? 'Pages will be filed in the suggested folders.'
    : 'Each address will be saved once in the chosen folder.';
}
destinationSelect.onchange = updateDestination;

async function chooseDestination(entries, label, close) {
  // Request access in the original click handler. Reading the available
  // folders and canceling the chooser never creates bookmarks.
  if (!(await chrome.permissions.request({ permissions: ['bookmarks'] })))
    throw Error('Allow bookmark access to choose a folder.');
  const folders = await request('bookmark-folders');
  if (pendingHistory) return;
  if (!folders.length) throw Error('Chrome has no writable bookmark folder.');
  const count = tabCount(entries);
  $('destination-heading').textContent = close
    ? 'Bookmark and close'
    : 'Bookmark ' + quantity(entries.length, 'page');
  $('destination-summary').textContent = [
    label,
    quantity(count, 'tab'),
    count !== entries.length
      ? quantity(entries.length, 'distinct address', 'distinct addresses')
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
  $('destination-confirm').textContent = close ? 'Bookmark and close' : 'Bookmark';
  const libraryTitle = folders.find((folder) => folder.libraryTitle)?.libraryTitle || libraryName;
  destinationSelect.replaceChildren(
    new Option(`${libraryTitle} · suggested folders`, 'library'),
    ...folders.map(({ id, title }) => new Option(title, id)),
  );
  destinationSelect.value = folders.some((folder) => folder.id === lastFolder)
    ? lastFolder
    : 'library';
  $('destination-new-folder').value = '';
  updateDestination();
  folderDialog.returnValue = '';
  const closed = new Promise((resolve) =>
    folderDialog.addEventListener('close', resolve, { once: true }),
  );
  folderDialog.showModal();
  await closed;
  if (folderDialog.returnValue !== 'save' || pendingHistory) return;
  return destinationSelect.value === 'library'
    ? null
    : {
        folderId: destinationSelect.value,
        subfolder: $('destination-new-folder').value.trim(),
      };
}

function entriesForAction(items) {
  const byUrl = new Map();
  const paths = new Map(pages.map((p) => [p.url, p.path]));
  for (const item of items) {
    const entry = byUrl.get(item.url) || {
      title: item.title || item.url,
      url: item.url,
      ids: new Set(),
      path: item.path || paths.get(item.url) || starterPath(item.title || '', item.url),
    };
    for (const id of item.ids || [item.tabId]) {
      if (Number.isInteger(id)) entry.ids.add(id);
    }
    if (entry.ids.size) byUrl.set(item.url, entry);
  }
  return Array.from(byUrl.values(), (entry) => ({ ...entry, ids: [...entry.ids] }));
}

async function runTabAction(action, items, label) {
  if (busy || reviewBusy) return;
  const entries = entriesForAction(items);
  if (!entries.length) return;
  const bookmark = action !== 'close';
  const close = action !== 'bookmark';
  const notice = (text, error = false) => {
    if (workspaceView === 'duplicates') reviewer?.notice(text, error);
    else status(text);
  };
  const trigger = document.activeElement;
  setBusy(true);
  try {
    const destination = bookmark ? await chooseDestination(entries, label, close) : undefined;
    if (bookmark && destination === undefined) return;
    notice(bookmark ? 'Saving bookmarks…' : 'Closing tabs…');
    const result = await request(bookmark ? 'bookmark-organizer' : 'close-organizer', {
      entries,
      close,
      windowId,
      destination,
    });
    const message = [];
    if (bookmark) {
      lastFolder = destination ? result.rootId : 'library';
      $('open-library').hidden = false;
      $('open-library').onclick = () =>
        chrome.tabs.create({ url: 'chrome://bookmarks/?id=' + encodeURIComponent(result.rootId) });
      message.push(quantity(result.added, 'new bookmark') + ' saved.');
      if (result.added < entries.length)
        message.push(quantity(entries.length - result.added, 'page') + ' already filed.');
    }
    if (close) {
      message.push(quantity(result.closed, 'tab') + ' closed.');
      const remaining = tabCount(entries) - result.closed;
      if (remaining) message.push(quantity(remaining, 'tab') + ' stayed open.');
    }
    await refresh();
    reviewer?.refresh();
    notice(message.join(' '));
  } catch (e) {
    notice(e.message, true);
  } finally {
    setBusy(false);
    if (document.activeElement === document.body)
      (trigger?.isConnected && trigger.checkVisibility() && trigger !== document.body
        ? trigger
        : $('scope-location')
      ).focus({ preventScroll: true });
  }
}
function selectedAction(action) {
  return runTabAction(
    action,
    pages.filter((p) => p.selected),
    currentScope()?.label,
  );
}
$('save').onclick = () => selectedAction('bookmark');
$('archive').onclick = () => selectedAction('archive');
$('close-only').onclick = () => selectedAction('close');
async function init() {
  restoreViewState();
  await refresh();
  await showWorkspace();
  // Reconcile changes from other windows and the URL/title of a freshly restored tab.
  window.addEventListener('focus', scheduleRefresh);
  document.addEventListener('visibilitychange', scheduleRefresh);
  for (const event of [
    chrome.tabs.onCreated,
    chrome.tabs.onRemoved,
    chrome.tabs.onReplaced,
    chrome.tabs.onAttached,
    chrome.tabs.onDetached,
    chrome.tabs.onActivated,
  ])
    event.addListener(scheduleRefresh);
  chrome.tabs.onUpdated.addListener((_id, change) => {
    if (
      change.status === 'complete' ||
      ['url', 'title', 'pinned', 'audible', 'discarded'].some((key) => key in change)
    )
      scheduleRefresh();
  });
  if (await chrome.permissions.contains({ permissions: ['bookmarks'] }))
    knownFolders = folderPaths((await libraryLocation(chrome)).root);
  try {
    availability = (await globalThis.LanguageModel?.availability(languageOptions)) || 'unavailable';
  } catch {
    availability = 'unavailable';
  }
  $('model').textContent =
    availability === 'unavailable'
      ? 'Chrome’s on-device AI is unavailable here. Starter folders and manual editing are available.'
      : availability === 'available'
        ? 'Chrome’s on-device AI can refine these folders using page titles and site names.'
        : 'Chrome needs a local model download to refine the folders with AI.';
  controls();
}
init().catch((e) => status(e.message));
