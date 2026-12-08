import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBookmarkDraft,
  closeSessionKey,
  loadBookmarkDraft,
  saveBookmarkDraft,
  pendingBookmarkDraft,
  updateBookmarkOptions,
} from '../extension/lib/bookmark-draft.js';
import { bulkActions } from '../extension/lib/bulk.js';
function fixture() {
  const local = {},
    session = {},
    tabs = new Map(),
    folders = [
      { id: 'root', folderType: 'bookmarks-bar', title: 'Bookmarks', children: [] },
      { id: 'other', folderType: 'other', title: 'Other bookmarks', children: [] },
    ],
    items = [];
  let allowed = false,
    next = 0,
    failure = '';
  const api = {
    runtime: { getURL: () => 'chrome-extension://test/' },
    storage: {
      local: {
        get: async () => structuredClone(local),
        set: async (patch) => Object.assign(local, structuredClone(patch)),
      },
      session: {
        get: async () => structuredClone(session),
        set: async (patch) => Object.assign(session, patch),
        remove: async (key) => {
          delete session[key];
        },
      },
    },
    tabs: {
      query: async (filter) => [...tabs.values()].filter((t) => !filter.active || t.active),
      get: async (id) => tabs.get(id),
      remove: async (id) => tabs.delete(id),
    },
    tabGroups: { query: async () => [] },
    permissions: { contains: async () => allowed },
    bookmarks: {
      getTree: async () => structuredClone([{ id: '0', children: folders }]),
      getChildren: async (id) => items.filter((item) => item.parentId === id),
      get: async (id) => items.filter((item) => item.id === id),
      create: async (data) => {
        if (data.url === failure) throw Error('failed');
        const parent = [...folders, ...items].find((node) => node.id === data.parentId);
        assert(parent?.children, 'Bookmark destination must be a folder');
        const item = { id: String(++next), dateAdded: Date.now(), ...data };
        if (!data.url) item.children = [];
        items.push(item);
        parent.children.push(item);
        return item;
      },
    },
  };
  return {
    api,
    folders,
    items,
    tabs,
    allow: () => {
      allowed = true;
    },
    fail: (url) => {
      failure = url;
    },
  };
}
test('all 128 selected addresses survive permission approval and a new page instance', async () => {
  const f = fixture(),
    tabs = Array.from({ length: 128 }, (_, id) => ({
      tabId: id,
      title: `Tab ${id}`,
      url: `https://acme.com.br/${id}`,
    }));
  const draft = await createBookmarkDraft(f.api, tabs);
  // The popup and its in-memory data can now disappear.
  tabs[0].url = 'https://navigated.example/';
  const reopened = await loadBookmarkDraft(f.api, draft.id);
  assert.equal(
    (await pendingBookmarkDraft(f.api)).id,
    draft.id,
    'search can resume the saved selection after its page closes',
  );
  assert.equal(reopened.tabs.length, 128);
  assert.equal(reopened.tabs[0].url, 'https://acme.com.br/0');
  f.allow();
  reopened.folderId = 'root';
  await saveBookmarkDraft(f.api, reopened);
  const result = await bulkActions(f.api).bookmarkDraft(draft.id);
  assert.equal(result.count, 128);
  assert.equal((await loadBookmarkDraft(f.api, draft.id)).state, 'complete');
  assert.equal(await pendingBookmarkDraft(f.api), null, 'completed tasks disappear from search');
  await bulkActions(f.api).bookmarkDraft(draft.id);
  assert.equal(
    f.items.filter((item) => item.url).length,
    128,
    'a repeated submission must not duplicate bookmarks',
  );
});
test('denying permission leaves the saved selection untouched', async () => {
  const f = fixture(),
    draft = await createBookmarkDraft(f.api, [{ tabId: 1, title: 'Draft', url: 'https://x.com' }]);
  draft.folderId = 'root';
  await saveBookmarkDraft(f.api, draft);
  await assert.rejects(bulkActions(f.api).bookmarkDraft(draft.id), /Allow bookmark access/);
  assert.equal((await loadBookmarkDraft(f.api, draft.id)).tabs.length, 1);
  assert.equal(f.items.length, 0);
});
test('partial bookmark failures retain the failed entries and reuse their new folder', async () => {
  const f = fixture();
  f.allow();
  f.fail('https://b.com');
  const draft = await createBookmarkDraft(f.api, [
    { url: 'https://a.com', title: 'A' },
    { url: 'https://b.com', title: 'B' },
    { url: 'https://a.com', title: 'Duplicate' },
  ]);
  draft.folderId = 'root';
  draft.title = 'Acme research';
  await saveBookmarkDraft(f.api, draft);
  const bulk = bulkActions(f.api);
  assert.deepEqual(await bulk.bookmarkDraft(draft.id), { count: 1, skipped: 1, failed: 1 });
  const remaining = await loadBookmarkDraft(f.api, draft.id);
  assert.equal(remaining.tabs.length, 1);
  assert(remaining.createdFolderId);
  assert.equal(
    (await bulk.folders()).find((folder) => folder.lastUsed).id,
    remaining.createdFolderId,
  );
  f.fail('');
  const stale = { folderId: 'other', title: '', closeAfterSave: true };
  await updateBookmarkOptions(f.api, draft.id, stale);
  assert.notEqual((await loadBookmarkDraft(f.api, draft.id)).closeAfterSave, true);
  await assert.rejects(
    bulk.bookmarkDraft(draft.id, stale),
    /destination changed in another chooser/,
  );
  assert.equal(f.items.filter((item) => item.url).length, 1);
  assert.equal(
    (await bulk.bookmarkDraft(draft.id, { folderId: remaining.createdFolderId })).count,
    1,
  );
  assert.equal(f.items.filter((item) => !item.url).length, 1);
  assert.equal(f.items.filter((item) => item.url).length, 2);
});

test('bookmark and close verifies the destination and captured tab and journals only actual closes', async () => {
  const f = fixture();
  f.allow();
  const pages = Array.from({ length: 13 }, (_, i) => ({
    tabId: i + 1,
    title: 'Page ' + i,
    url: 'https://research.test/' + i,
  }));
  pages[2].url = pages[1].url;
  for (const { tabId, url } of pages) {
    f.tabs.set(tabId, { id: tabId, url, windowId: 1, index: tabId, status: 'complete' });
  }
  f.tabs.get(4).pinned = true;
  f.tabs.get(5).active = true;
  f.tabs.get(6).audible = true;
  f.tabs.get(7).url += '/changed';
  f.tabs.get(8).pendingUrl = pages[7].url + '/loading';
  f.tabs.get(9).incognito = true;
  f.fail(pages[9].url);
  f.api.scripting = {
    executeScript: async ({ target }) => [
      {
        frameId: 0,
        result: {
          status: target.tabId === 11 ? 'possible' : 'clear',
          reason: 'Page check',
          url: f.tabs.get(target.tabId).url,
          frames: 0,
        },
      },
    ],
  };
  const moved = pages[11].url;
  let verifications = 0;
  f.api.bookmarks.get = async (id) => {
    const item = f.items.find((item) => item.id === id);
    if (item?.url === moved && ++verifications === 2) item.parentId = 'other-folder';
    return item ? [item] : [];
  };
  f.tabs.delete(13);
  await f.api.bookmarks.create({ parentId: 'root', title: 'Existing', url: pages[0].url });
  const draft = await createBookmarkDraft(f.api, pages);
  const options = { folderId: 'root', closeAfterSave: true };
  const bulk = bulkActions(f.api);
  const result = await bulk.bookmarkDraft(draft.id, options);
  assert.deepEqual(result, { count: 9, skipped: 2, failed: 2, closed: 3, kept: 9 });
  assert.deepEqual([...f.tabs.keys()], [4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const after = await loadBookmarkDraft(f.api, draft.id);
  assert.deepEqual(after.tabs, [pages[9], pages[11]]);
  assert.equal(after.state, 'pending');
  assert.equal(after.closeBatches[0], (await bulk.undoInfo())[0].id);
  const journal = (await f.api.storage.local.get()).closedBatches;
  assert.deepEqual(
    journal[0].tabs.filter((t) => t.status === 'closed').map((t) => t.originalId),
    [1, 2, 3],
  );
  f.fail('');
  const finished = await bulk.bookmarkDraft(draft.id, options);
  assert.equal(finished.closed, 2);
  await updateBookmarkOptions(f.api, draft.id, { folderId: 'other', closeAfterSave: false });
  assert.equal((await loadBookmarkDraft(f.api, draft.id)).state, 'complete');
  assert.deepEqual(await bulk.bookmarkDraft(draft.id, options), finished);
});

test('old drafts can still save bookmarks after a browser restart without closing reused tab IDs', async () => {
  const f = fixture();
  f.allow();
  const page = { tabId: 1, url: 'https://field.test/', title: 'Field' };
  const draft = await createBookmarkDraft(f.api, [page]);
  await f.api.storage.session.remove(closeSessionKey(draft.id));
  const bulk = bulkActions(f.api);
  const options = { folderId: 'root', closeAfterSave: true };
  await assert.rejects(bulk.bookmarkDraft(draft.id, options), /earlier session/);
  await assert.rejects(
    bulk.bookmarkDraft(draft.id, { monthlyArchive: '2026-12', closeAfterSave: true }),
    /earlier session/,
  );
  assert.equal(f.items.length, 0);
  assert.deepEqual(await bulk.bookmarkDraft(draft.id, { ...options, closeAfterSave: false }), {
    count: 1,
    skipped: 0,
    failed: 0,
  });
});

test('the chooser follows actual bookmark saves, including native and duplicate-only saves', async () => {
  const f = fixture();
  f.allow();
  const bulk = bulkActions(f.api);
  const lastUsed = async () => (await bulk.folders()).find((folder) => folder.lastUsed)?.id;
  const url = 'https://research.test/reference';
  const manual = await f.api.bookmarks.create({ parentId: 'root', title: 'Research' });
  assert.equal(
    await lastUsed(),
    undefined,
    'creating a folder alone does not make it the last destination',
  );
  const old = await f.api.bookmarks.create({ parentId: manual.id, title: 'Reference', url });
  old.dateAdded = 1;
  await f.api.bookmarks.create({
    parentId: 'other',
    title: 'Native',
    url: 'https://research.test/native',
    dateAdded: 2,
  });
  f.folders.push({
    id: 'policy',
    unmodifiable: 'managed',
    children: [{ id: 'nested', children: [{ url: 'https://org.test', dateAdded: Date.now() }] }],
  });
  assert.equal(await lastUsed(), 'other', 'upgrade seeds from newest writable bookmark');
  const draft = await createBookmarkDraft(f.api, [{ tabId: 1, title: 'Reference', url }]);
  await updateBookmarkOptions(f.api, draft.id, { folderId: manual.id, title: '' });
  assert.equal(await lastUsed(), 'other', 'changing the chooser is not a save');
  assert.equal((await bulk.bookmarkDraft(draft.id)).skipped, 1);
  assert.equal(
    await lastUsed(),
    manual.id,
    'an explicit duplicate-only save updates the destination',
  );
  const { lastBookmarkSavedAt } = await f.api.storage.local.get();
  f.fail('https://research.test/failure');
  const failing = await createBookmarkDraft(f.api, [{ url: 'https://research.test/failure' }]);
  assert.equal((await bulk.bookmarkDraft(failing.id, { folderId: 'root', title: '' })).failed, 1);
  assert.equal(await lastUsed(), manual.id, 'a failed save leaves the previous destination');
  const native = await f.api.bookmarks.create({
    parentId: 'root',
    title: 'Newer',
    url: 'https://research.test/new',
    dateAdded: lastBookmarkSavedAt + 1,
  });
  assert.equal(await lastUsed(), 'root', 'a newer Chrome bookmark supersedes a remembered save');
  native.dateAdded = 0;
  f.folders[0].children = f.folders[0].children.filter((child) => child.id !== manual.id);
  assert.equal(
    await lastUsed(),
    'other',
    'a deleted last-used folder falls back to recent bookmarks',
  );
});

test('a monthly archive reuses both folders, closes verified tabs and retries remaining pages there', async () => {
  const f = fixture();
  f.allow();
  f.api.scripting = {
    executeScript: async ({ target }) => [
      { frameId: 0, result: { status: 'clear', url: f.tabs.get(target.tabId).url, frames: 0 } },
    ],
  };
  const bulk = bulkActions(f.api);
  const url = 'https://research.test/a';
  const broken = 'https://research.test/b';
  const entries = [url, url, broken].map((url, i) => ({ tabId: i + 1, title: 'Page', url }));
  entries.forEach(({ tabId, url }) =>
    f.tabs.set(tabId, { id: tabId, url, windowId: 1, index: tabId, status: 'complete' }),
  );
  const options = { monthlyArchive: '2026-12', closeAfterSave: true };
  const draft = await createBookmarkDraft(f.api, entries);
  const archive = await f.api.bookmarks.create({ parentId: 'other', title: 'TabNavigator' });
  f.fail(broken);
  const result = await bulk.bookmarkDraft(draft.id, options);
  assert.deepEqual(result, { count: 1, skipped: 1, failed: 1, closed: 2, kept: 0 });
  const pending = await loadBookmarkDraft(f.api, draft.id);
  const month = f.items.find((item) => item.id === pending.createdFolderId);
  assert.equal(pending.monthlyArchive, options.monthlyArchive);
  assert.equal(month.title, '2026-12');
  assert.equal(month.parentId, archive.id);
  assert.equal(f.items.find((item) => item.url === url).parentId, month.id);
  assert.deepEqual([...f.tabs.keys()], [3]);
  assert.equal((await bulk.folders()).find((folder) => folder.lastUsed).id, month.id);
  assert.equal((await bulk.undoInfo())[0].id, pending.closeBatches[0]);
  f.tabs.set(4, {
    id: 4,
    active: true,
    windowId: 1,
    url: 'chrome-extension://test/bookmarks.html',
  });
  f.fail('');
  await assert.rejects(
    bulk.bookmarkDraft(draft.id, { folderId: 'root', closeAfterSave: true }),
    /destination changed in another chooser/,
  );
  assert.equal(f.tabs.has(3), true, 'stale chooser leaves the remaining tab open');
  assert.equal(
    f.items.some((item) => item.url === broken),
    false,
  );
  await assert.rejects(
    bulk.bookmarkDraft(draft.id, { ...options, monthlyArchive: '2027-01' }),
    /already has a bookmark destination/,
  );
  assert.equal((await bulk.bookmarkDraft(draft.id, options)).closed, 1);
  assert.equal(
    (await bulk.bookmarkDraft(draft.id, options)).closed,
    1,
    'repeating submission returns the completed result',
  );
  const another = await createBookmarkDraft(f.api, [{ url }]);
  assert.equal((await bulk.bookmarkDraft(another.id, options)).skipped, 1);
  const next = await createBookmarkDraft(f.api, [{ url }]);
  assert.equal(
    (await bulk.bookmarkDraft(next.id, { ...options, monthlyArchive: '2027-01' })).count,
    1,
  );
  assert.deepEqual(
    f.items.filter((item) => !item.url).map((folder) => folder.title),
    ['TabNavigator', '2026-12', '2027-01'],
  );
});

test('monthly archive requires a writable Other bookmarks root and a valid month', async () => {
  const f = fixture();
  f.allow();
  const bulk = bulkActions(f.api);
  const draft = await createBookmarkDraft(f.api, [{ url: 'https://field.test/' }]);
  for (const month of ['2026-13', '2026-00', '2026/01', '../../2026-12']) {
    await assert.rejects(
      bulk.bookmarkDraft(draft.id, { monthlyArchive: month, closeAfterSave: true }),
      /valid month/,
    );
  }
  const other = f.folders[1];
  other.unmodifiable = 'managed';
  assert.equal(
    (await bulk.folders()).find((folder) => folder.monthlyArchiveParent),
    undefined,
  );
  await assert.rejects(
    bulk.bookmarkDraft(draft.id, { monthlyArchive: '2026-12', closeAfterSave: true }),
    /unavailable/,
  );
  assert.equal(f.items.length, 0);
  delete other.unmodifiable;
  delete other.folderType;
  other.id = '2';
  assert.equal(
    (await bulk.folders()).find((folder) => folder.monthlyArchiveParent).id,
    '2',
    'older Chrome uses the legacy root ID',
  );
  other.folderType = 'mobile';
  assert.equal(
    (await bulk.folders()).find((folder) => folder.monthlyArchiveParent),
    undefined,
  );
});
