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
  ready = false;
const undo = createUndoBars($('bookmark-undo'), { restore });
const quantity = (n, noun) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;
const message = (text, error = false) => {
  $('bookmark-notice').textContent = text;
  $('bookmark-notice').hidden = !text;
  $('bookmark-notice').classList.toggle('error', error);
};
function formOptions() {
  return {
    folderId: draft.folderId,
    title: draft.title,
    closeAfterSave: $('bookmark-close').checked,
  };
}
function remember() {
  const options = formOptions();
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
    ? 'You can find these pages in your chosen Chrome bookmark folder.'
    : 'Choose a Chrome bookmark folder for these pages.';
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
    $('bookmark-destination').replaceChildren();
    for (const folder of folders) {
      const option = document.createElement('option');
      option.value = folder.id;
      option.textContent = folder.title;
      $('bookmark-destination').append(option);
    }
    if (!folders.some((folder) => folder.id === draft.folderId))
      draft.folderId = folders[0]?.id || '';
    $('bookmark-destination').value = draft.createdFolderId || draft.folderId;
    $('bookmark-name').value = draft.title || '';
    $('bookmark-close').checked = sameSession && draft.closeAfterSave === true;
    await remember();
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
$('save-bookmarks').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  sync();
  try {
    await saving;
    const result = await request('bookmark-draft', { id, options: formOptions() });
    draft = await loadBookmarkDraft(chrome, id);
    showResult(result);
  } catch (error) {
    message(error.message, true);
  } finally {
    busy = false;
    sync();
    await refreshUndo().catch((error) => message(error.message, true));
  }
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
