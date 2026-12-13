import { request, applyTheme } from './lib/client.js';
import { closeSessionKey, discardBookmarkDraft, loadBookmarkDraft } from './lib/bookmark-draft.js';
import { createUndoBars } from './lib/undo-bars.js';
const $ = (id) => document.getElementById(id),
  id = new URLSearchParams(location.search).get('draft');
let draft,
  busy = false,
  allowed = false,
  sameSession = false,
  limit = 30,
  saving = Promise.resolve(),
  ready = false,
  monthlyParent = '',
  displayedMonth = '',
  monthTimer;
const undo = createUndoBars($('bookmark-undo'), { restore });
const quantity = (n, noun) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;
const message = (text, error = false) => {
  $('bookmark-notice').textContent = text;
  $('bookmark-notice').hidden = !text;
  $('bookmark-notice').classList.toggle('error', error);
};
function formOptions() {
  return {
    folderId: draft.createdFolderId || draft.folderId,
    title: draft.createdFolderId ? '' : draft.title,
    closeAfterSave: $('bookmark-close').checked,
  };
}
function remember(missingFolderId) {
  const options = formOptions();
  if (missingFolderId) options.missingFolderId = missingFolderId;
  saving = saving.catch(() => {}).then(() => request('bookmark-draft-options', { id, options }));
  saving.catch((error) => message(`Could not keep your selection: ${error.message}`, true));
  return saving;
}
function showResult(result) {
  const parts = [`${quantity(result.count, 'bookmark')} saved.`];
  if (result.skipped)
    parts.push(
      `${result.skipped.toLocaleString()} repeated ${result.skipped === 1 ? 'address' : 'addresses'} skipped.`,
    );
  if (result.failed)
    parts.push(
      `${quantity(result.failed, 'tab')} still need${result.failed === 1 ? 's' : ''} a bookmark. Try saving again.`,
    );
  if (result.closed !== undefined) {
    parts.push(`${quantity(result.closed, 'tab')} closed.`);
    if (result.kept) parts.push(`Skipped closing ${quantity(result.kept, 'tab')}.`);
  } else parts.push('Your tabs stayed open.');
  message(parts.join(' '), Boolean(result.failed));
}
async function refreshUndo() {
  if (!draft?.closeBatches?.length) return;
  const { undo: batches } = await request('snapshot');
  undo.set(
    batches.filter((batch) => draft.closeBatches.includes(batch.id)),
    { disabled: busy },
  );
}
async function restore(batchId) {
  if (busy) return;
  busy = true;
  sync();
  try {
    const result = await request('undo-close', { id: batchId, activate: false });
    message(
      `${quantity(result.count, 'tab')} restored.${result.failed ? ' Some tabs could not be restored. Try Restore again.' : ''}`,
      Boolean(result.failed),
    );
  } catch (error) {
    message(error.message, true);
  } finally {
    busy = false;
    sync();
    await refreshUndo().catch((error) => message(error.message, true));
  }
}
function updateMonthlyPath() {
  const now = new Date();
  displayedMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  $('bookmark-monthly-path').textContent = `${monthlyParent} / ${displayedMonth}`;
  clearTimeout(monthTimer);
  if (!$('bookmark-monthly-section').hidden) {
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    monthTimer = setTimeout(updateMonthlyPath, tomorrow - now);
  }
}
function sync() {
  if (!draft) return;
  const complete = draft.state === 'complete';
  const count = complete ? draft.originalCount : draft.tabs.length;
  const unique = complete
    ? draft.originalUniqueCount
    : new Set(draft.tabs.map((tab) => tab.url)).size;
  $('selected-count').textContent = count.toLocaleString();
  $('selected-label').textContent = count === 1 ? 'tab selected' : 'tabs selected';
  $('unique-count').textContent = unique.toLocaleString();
  $('unique-label').textContent = unique === 1 ? 'unique bookmark' : 'unique bookmarks';
  $('permission-card').hidden = allowed || complete;
  $('folder-card').hidden = !allowed || complete;
  $('save-bookmarks').disabled =
    busy || !ready || !allowed || complete || !draft.folderId || !draft.tabs.length;
  $('save-bookmarks').textContent = busy
    ? 'Saving…'
    : complete
      ? 'Saved'
      : $('bookmark-close').checked
        ? `Bookmark and close ${quantity(count, 'tab')}`
        : `Save ${quantity(unique, 'bookmark')}`;
  $('bookmark-summary').hidden = complete;
  $('bookmark-summary').textContent = !sameSession
    ? 'You can still save these pages. To close tabs from an earlier session, select them again.'
    : $('bookmark-close').checked
      ? 'Tabs close after their bookmarks are saved. Pinned, active and playing tabs stay open.'
      : 'Your tabs stay open.';
  $('bookmark-close').disabled = busy || !sameSession;
  $('bookmark-heading').textContent = complete
    ? 'Saved to Chrome bookmarks'
    : 'Save to Chrome bookmarks';
  $('bookmark-intro').textContent = complete
    ? draft.monthlyArchive
      ? `In Tab Terrier, turn on Bookmarks and search for ${draft.monthlyArchive} to find these pages again.`
      : 'Find these pages again in Tab Terrier. Turn on Bookmarks and search by title or folder name.'
    : 'Choose a Chrome bookmark folder for these pages.';
  $('bookmark-monthly-section').hidden =
    complete || !allowed || !monthlyParent || !sameSession || Boolean(draft.createdFolderId);
  $('bookmark-monthly').disabled = busy || !ready || !draft.tabs.length;
  updateMonthlyPath();
  $('bookmark-monthly-label').textContent =
    `Save to monthly folder and close ${quantity(count, 'tab')}`;
  $('discard-draft').textContent = complete ? 'Done' : 'Cancel';
  $('save-bookmarks').hidden = complete;
  $('bookmark-preview').hidden = complete;
  for (const key of [
    'bookmark-destination',
    'bookmark-name',
    'allow-bookmarks',
    'discard-draft',
    'close-bookmarks',
  ])
    $(key).disabled = busy;
  $('bookmark-destination').disabled ||= Boolean(draft.createdFolderId);
  $('bookmark-name').disabled ||= Boolean(draft.createdFolderId);
  $('bookmark-selection-title').textContent = complete
    ? 'Completed selection'
    : `Selected pages (${draft.tabs.length})`;
  $('bookmark-list').replaceChildren(
    ...draft.tabs.slice(0, limit).map((tab) => {
      const item = document.createElement('div');
      item.className = 'bookmark-item';
      const title = document.createElement('strong');
      title.textContent = tab.title;
      const url = document.createElement('span');
      url.textContent = tab.url;
      item.append(title, url);
      return item;
    }),
  );
  $('bookmark-more').hidden = draft.tabs.length <= limit;
}
async function loadFolders() {
  allowed = await chrome.permissions.contains({ permissions: ['bookmarks'] });
  if (allowed && draft.state !== 'complete') {
    const folders = await request('bookmark-folders');
    const archive = folders.find((folder) => folder.monthlyArchiveParent);
    monthlyParent = archive ? `${archive.title} / ${archive.archiveName}` : '';
    const lastUsed = folders.find((folder) => folder.lastUsed);
    $('bookmark-destination').replaceChildren();
    for (const folder of folders) {
      const option = document.createElement('option');
      option.value = folder.id;
      option.textContent = folder.lastUsed ? `${folder.title} · Last used` : folder.title;
      if (folder.lastUsed) $('bookmark-destination').prepend(option);
      else $('bookmark-destination').append(option);
    }
    let missingFolderId;
    if (draft.createdFolderId && !folders.some((folder) => folder.id === draft.createdFolderId)) {
      missingFolderId = draft.createdFolderId;
      delete draft.createdFolderId;
      delete draft.monthlyArchive;
      draft.title = '';
    }
    if (!folders.some((folder) => folder.id === draft.folderId))
      draft.folderId = lastUsed?.id || folders[0]?.id || '';
    $('bookmark-destination').value = draft.createdFolderId || draft.folderId;
    $('bookmark-name').value = draft.createdFolderId ? '' : draft.title || '';
    $('bookmark-close').checked = sameSession && draft.closeAfterSave === true;
    await remember(missingFolderId);
  }
  sync();
}
$('allow-bookmarks').addEventListener('click', async () => {
  try {
    // Selection was written to local storage before this page was opened.
    if (!(await chrome.permissions.request({ permissions: ['bookmarks'] }))) {
      message('Bookmark access was not granted. Try again or cancel.');
      return;
    }
    await loadFolders();
    message('');
  } catch (error) {
    message(error.message, true);
  }
});
$('bookmark-destination').addEventListener('change', () => {
  draft.folderId = $('bookmark-destination').value;
  remember();
  sync();
});
$('bookmark-name').addEventListener('input', () => {
  draft.title = $('bookmark-name').value;
  remember();
});
$('bookmark-close').addEventListener('change', () => {
  remember();
  sync();
});
$('bookmark-more').addEventListener('click', () => {
  limit += 30;
  sync();
});
async function save(options) {
  if (busy) return;
  busy = true;
  sync();
  try {
    await saving;
    const result = await request('bookmark-draft', { id, options });
    draft = await loadBookmarkDraft(chrome, id);
    if (draft.state !== 'complete') await loadFolders();
    showResult(result);
  } catch (error) {
    draft = (await loadBookmarkDraft(chrome, id)) || draft;
    await loadFolders().catch(() => {});
    message(error.message, true);
  } finally {
    busy = false;
    sync();
    await refreshUndo().catch((error) => message(error.message, true));
  }
}
$('save-bookmarks').addEventListener('click', () => save(formOptions()));
$('bookmark-monthly').addEventListener('click', () =>
  save({ monthlyArchive: displayedMonth, closeAfterSave: true }),
);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) sync();
});
async function cancel() {
  if (busy) return;
  await saving.catch(() => {});
  await discardBookmarkDraft(chrome, id);
  window.close();
}
$('discard-draft').addEventListener('click', () =>
  cancel().catch((error) => message(error.message, true)),
);
$('close-bookmarks').addEventListener('click', () =>
  cancel().catch((error) => message(error.message, true)),
);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    cancel().catch((error) => message(error.message, true));
  }
});
try {
  draft = await loadBookmarkDraft(chrome, id);
  if (!draft)
    throw Error(
      'This saved selection was not found. Select tabs in search and choose Add to bookmark folder.',
    );
  const [snapshot, session] = await Promise.all([
    request('snapshot'),
    chrome.storage.session.get(closeSessionKey(id)),
  ]);
  sameSession = Boolean(session[closeSessionKey(id)]);
  applyTheme(snapshot.settings.theme);
  ready = Boolean(snapshot.closeReviewVersion);
  if (!ready)
    message(
      'Reload the extension in Chrome’s Extensions page, then reload this page to finish the update.',
      true,
    );
  await loadFolders();
  if (draft.result) showResult(draft.result);
  await refreshUndo();
  chrome.storage.local.onChanged.addListener((changes) => {
    if (changes.closedBatches && !busy)
      refreshUndo().catch((error) => message(error.message, true));
  });
} catch (error) {
  message(error.message, true);
}
