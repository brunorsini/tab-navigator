export const draftKey = (id) => `bookmarkDraft:${id}`;
export const closeSessionKey = (id) => `bookmarkCloseSession:${id}`;
export async function createBookmarkDraft(api, tabs) {
  const id = crypto.randomUUID();
  const draft = {
    id,
    at: Date.now(),
    folderId: '',
    title: '',
    state: 'pending',
    tabs: tabs
      .map((tab) => ({
        tabId: tab.tabId,
        title: tab.title,
        url: tab.url,
      }))
      .filter((tab) => /^(https?:|file:|chrome:|about:blank)/.test(tab.url || '')),
  };
  if (!draft.tabs.length) throw Error('No bookmarkable tabs were selected.');
  draft.originalCount = draft.tabs.length;
  draft.originalUniqueCount = new Set(draft.tabs.map((tab) => tab.url)).size;
  // Chrome only guarantees that tab IDs identify the same tab within this browser session.
  await api.storage.session.set({ [closeSessionKey(id)]: true });
  await api.storage.local.set({ [draftKey(id)]: draft, latestBookmarkDraft: id });
  return draft;
}
export async function loadBookmarkDraft(api, id) {
  return (await api.storage.local.get(draftKey(id)))[draftKey(id)];
}
export function savedBookmarkDestination(folderId) {
  return { lastBookmarkFolderId: folderId, lastBookmarkSavedAt: Date.now() };
}
export async function saveBookmarkDraft(api, draft, savedFolderId) {
  const patch = { [draftKey(draft.id)]: draft };
  if (savedFolderId) Object.assign(patch, savedBookmarkDestination(savedFolderId));
  await api.storage.local.set(patch);
}
export function discardBookmarkDraft(api, id) {
  return Promise.all([
    api.storage.local.remove(draftKey(id)),
    api.storage.session.remove(closeSessionKey(id)),
  ]);
}
export function conflictsWithSavedFolder(draft, options) {
  return (
    draft.createdFolderId &&
    (options.folderId !== draft.createdFolderId || Boolean(options.title?.trim()))
  );
}
export async function updateBookmarkOptions(api, id, options) {
  const draft = await loadBookmarkDraft(api, id);
  if (!draft || draft.state !== 'pending') return;
  if (options.missingFolderId && options.missingFolderId === draft.createdFolderId) {
    delete draft.createdFolderId;
    delete draft.monthlyArchive;
  }
  if (conflictsWithSavedFolder(draft, options)) return;
  if (!draft.createdFolderId) {
    draft.folderId = options.folderId;
    draft.title = options.title;
  }
  draft.closeAfterSave = options.closeAfterSave === true;
  await saveBookmarkDraft(api, draft);
}
export async function pendingBookmarkDraft(api) {
  const { latestBookmarkDraft } = await api.storage.local.get('latestBookmarkDraft');
  if (!latestBookmarkDraft) return null;
  const draft = await loadBookmarkDraft(api, latestBookmarkDraft);
  return draft?.state === 'pending' && draft.tabs.length ? draft : null;
}
