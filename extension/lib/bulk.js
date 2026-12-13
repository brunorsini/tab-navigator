// Chrome's recently-closed list is capped. Keep our own durable recovery journal
// BEFORE closing anything, so large batches and popup/worker exits remain undoable.
import { closeReviews } from './close-review.js';
import { checkTabInput } from './input-check.js';
import {
  closeSessionKey,
  conflictsWithSavedFolder,
  loadBookmarkDraft,
  saveBookmarkDraft,
  savedBookmarkDestination,
} from './bookmark-draft.js';
import { UNDO_DURATION, undoExpiry } from './undo-time.js';
import { bookmarkFolders, childBookmarkFolder } from './organizer.js';
export function bulkActions(api) {
  const reviews = closeReviews(api);
  const getJournal = async () =>
    ((await api.storage.local.get('closedBatches')).closedBatches || []).filter(
      (batch) => undoExpiry(batch) > Date.now(),
    );
  const save = (closedBatches) => api.storage.local.set({ closedBatches });
  const liveTabs = async (ids, allowEmpty = false) => {
    if (!Array.isArray(ids) || !ids.length) throw new Error('Select at least one open tab.');
    const wanted = new Set(ids.filter(Number.isInteger));
    const tabs = (await api.tabs.query({})).filter(
      (tab) => wanted.has(tab.id) && !tab.incognito && !tab.url?.startsWith(api.runtime.getURL('')),
    );
    if (!tabs.length && !allowEmpty) throw new Error('Those tabs are no longer open.');
    return tabs;
  };
  async function undoInfo() {
    const batches = await getJournal();
    return batches
      .map((batch) => {
        const remaining = batch.tabs.filter(
          (tab) => tab.status !== 'restored' && tab.status !== 'not-closed',
        );
        return {
          id: batch.id,
          at: batch.at,
          expiresAt: undoExpiry(batch),
          count: remaining.length,
          preview: remaining
            .slice(0, 3)
            .map((tab) => ({ title: tab.title?.trim() || '', url: tab.url })),
        };
      })
      .filter((batch) => batch.count);
  }
  async function prepareClose(ids, keepers) {
    return reviews.prepare(await liveTabs(ids), keepers);
  }
  async function closeOne(id) {
    if (!Number.isInteger(id)) throw Error('Choose an open tab to close.');
    return closeSelected([id]);
  }
  async function closeSelected(ids, expectedUrls, windowId) {
    return performClose(ids, { expectedUrls, windowId });
  }
  async function close(ids, approval) {
    return performClose(ids, { review: approval || {} });
  }
  async function closeDuplicates(groups, windowId, unpinnedScope = false) {
    const expectedUrls = new Map();
    const keepers = new Map();
    const approvedProtected = new Map();
    const lifecycle = { loaded: 0, unloaded: 0 };
    for (const { url, keepIds, closeIds, closeAll, protectedIds = [] } of groups) {
      if (!/^https?:\/\//.test(url) || !Array.isArray(keepIds) || !Array.isArray(closeIds))
        continue;
      const targets = new Set(closeIds.filter(Number.isInteger));
      const all = closeAll === true && !keepIds.length && targets.size >= 2;
      if (!all && !keepIds.length) continue;
      if (!all) keepers.set(url, keepIds);
      const approved = new Set(protectedIds);
      for (const id of targets) {
        expectedUrls.set(id, url);
        if (all || approved.has(id)) approvedProtected.set(id, url);
      }
    }
    if (!expectedUrls.size) return { count: 0, skipped: 0, protected: [], lifecycle };
    const result = await performClose([...expectedUrls.keys()], {
      expectedUrls,
      keepers,
      approvedProtected,
      windowId,
      unpinnedScope,
      lifecycle,
    });
    return { ...result, lifecycle };
  }
  async function hasKeeper(ids, url, wanted, windowId, unpinnedScope) {
    for (const id of ids) {
      if (wanted.has(id)) continue;
      const tab = await api.tabs.get(id).catch(() => null);
      if (
        tab?.url === url &&
        !tab.pendingUrl &&
        !tab.incognito &&
        (!unpinnedScope || !tab.pinned) &&
        (windowId == null || tab.windowId === windowId)
      )
        return true;
    }
    return false;
  }
  async function performClose(
    ids,
    {
      review,
      expectedUrls,
      keepers,
      approvedProtected,
      windowId,
      unpinnedScope,
      lifecycle,
      bookmarkCheck,
    },
  ) {
    const live = await liveTabs(ids, Boolean(expectedUrls));
    const canCloseState = (tab) =>
      (!tab.pinned && !tab.active && !tab.audible) || approvedProtected?.get(tab.id) === tab.url;
    const selected = expectedUrls
      ? live.filter(
          (t) =>
            canCloseState(t) &&
            (windowId == null || t.windowId === windowId) &&
            !t.pendingUrl &&
            expectedUrls.get(t.id) === t.url,
        )
      : live;
    const { eligible: tabs, rejected } = review
      ? await reviews.authorize(selected, review)
      : { eligible: selected, rejected: [] };
    const requested = expectedUrls ? ids.length : selected.length;
    if (!tabs.length) return { count: 0, skipped: requested, protected: rejected };
    if (
      tabs.some(
        (tab) => !/^(https?:|file:|chrome:|about:blank)/.test(tab.pendingUrl || tab.url || ''),
      )
    ) {
      throw new Error(
        'Some selected tabs cannot be reopened safely. Deselect them before closing.',
      );
    }
    const [groups, [current]] = await Promise.all([
      api.tabGroups.query({}),
      api.tabs.query({ active: true, lastFocusedWindow: true }),
    ]);
    const batches = await getJournal();
    const batch = {
      id: crypto.randomUUID(),
      at: Date.now(),
      currentId: current?.id,
      tabs: tabs.map((tab) => ({
        originalId: tab.id,
        url: tab.pendingUrl || tab.url,
        title: tab.title,
        index: tab.index,
        windowId: tab.windowId,
        pinned: tab.pinned,
        status: 'pending',
        group: groups.find((group) => group.id === tab.groupId) || null,
      })),
    };
    batches.push(batch);
    await save(batches); // A full disk or storage quota must prevent the close.
    const all = await api.tabs.query({});
    const wanted = new Set(tabs.map((tab) => tab.id));
    const windowCounts = new Map();
    for (const tab of all)
      windowCounts.set(tab.windowId, (windowCounts.get(tab.windowId) || 0) + 1);
    let closed = 0;
    const deadline = Date.now() + 30000;
    const approvals = new Map(tabs.map((tab) => [tab.id, tab.closeApproval]));
    for (const row of batch.tabs) {
      try {
        if (Date.now() > deadline) {
          row.status = 'not-closed';
          rejected.push({
            tabId: row.originalId,
            reason: 'The batch reached its time limit. This tab stayed open.',
          });
          continue;
        }
        const current = await api.tabs.get(row.originalId).catch(() => null);
        if (!current || (current.pendingUrl || current.url) !== row.url) {
          row.status = 'not-closed';
          continue;
        }
        const approval = approvals.get(row.originalId);
        if (review || keepers || bookmarkCheck) {
          const check = await checkTabInput(api, current);
          // Inline Close is explicit. Check accessible live pages for edits, without
          // requesting site access or waking discarded tabs to perform a scan.
          const allowedUnchecked =
            (keepers || bookmarkCheck) && (check.noSiteAccess || check.discarded);
          if (
            check.status !== 'clear' &&
            !allowedUnchecked &&
            !(approval?.acknowledged && check.status === approval.status)
          ) {
            row.status = 'not-closed';
            rejected.push({ tabId: row.originalId, reason: check.reason });
            continue;
          }
        }
        const keeperIds = keepers?.get(row.url) || approval?.keeperIds;
        if (keeperIds && !(await hasKeeper(keeperIds, row.url, wanted, windowId, unpinnedScope))) {
          row.status = 'not-closed';
          rejected.push({
            tabId: row.originalId,
            reason: 'The copy to keep is no longer available.',
          });
          continue;
        }
        const validTarget = (tab) =>
          tab &&
          !tab.incognito &&
          (windowId == null || tab.windowId === windowId) &&
          (!expectedUrls || (!tab.pendingUrl && tab.windowId === row.windowId)) &&
          (!expectedUrls || canCloseState(tab)) &&
          (tab.pendingUrl || tab.url) === row.url;
        if (bookmarkCheck && !(await bookmarkCheck(row.url))) {
          row.status = 'not-closed';
          continue;
        }
        let latest = await api.tabs.get(row.originalId).catch(() => null);
        if (!validTarget(latest)) {
          row.status = 'not-closed';
          continue;
        }
        if (windowCounts.get(row.windowId) <= 1) {
          await api.tabs.create({ windowId: row.windowId, active: false });
          windowCounts.set(row.windowId, 2);
          latest = await api.tabs.get(row.originalId).catch(() => null);
          if (!validTarget(latest)) {
            row.status = 'not-closed';
            continue;
          }
        }
        await api.tabs.remove(row.originalId);
        windowCounts.set(row.windowId, windowCounts.get(row.windowId) - 1);
        row.status = 'closed';
        closed++;
        if (lifecycle && typeof latest.discarded === 'boolean')
          lifecycle[latest.discarded ? 'unloaded' : 'loaded']++;
      } catch {
        row.status = 'not-closed';
      }
    }
    batch.expiresAt = Date.now() + UNDO_DURATION;
    await save(batches);
    const result = { count: closed, skipped: requested - closed, protected: rejected };
    if (bookmarkCheck && closed) result.batchId = batch.id;
    return result;
  }
  async function undo(id) {
    const batches = await getJournal();
    const batch = batches.find((item) => item.id === id);
    if (!batch)
      throw new Error(
        'This close has already been undone or its one-minute restore time has ended.',
      );
    const windows = new Map(),
      groups = new Map();
    let restored = 0,
      failed = 0;
    let target;
    for (const row of [...batch.tabs].sort(
      (a, b) => a.windowId - b.windowId || a.index - b.index,
    )) {
      if (row.status === 'restored' || row.status === 'not-closed') continue;
      // Recover a worker interrupted between removal and journal finalization.
      if (row.status === 'pending') {
        const original = await api.tabs.get(row.originalId).catch(() => null);
        if (original && (original.pendingUrl || original.url) === row.url) {
          row.status = 'not-closed';
          await save(batches);
          continue;
        }
      }
      try {
        let windowId = windows.get(row.windowId) || row.windowId;
        const existingWindow = await api.windows.get(windowId).catch(() => null);
        if (!existingWindow) {
          const window = await api.windows.create({ focused: false });
          windowId = window.id;
          windows.set(row.windowId, windowId);
        }
        const tab = await api.tabs.create({
          windowId,
          url: row.url,
          index: row.index,
          active: false,
          pinned: Boolean(row.pinned),
        });
        row.status = 'restored';
        row.restoredId = tab.id;
        await save(batches); // Persist progress so retries never duplicate completed rows.
        restored++;
        if (!target || row.originalId === batch.currentId)
          target = { tabId: tab.id, windowId: tab.windowId };
        if (row.group && !row.pinned) {
          try {
            const key = `${windowId}:${row.group.id}`;
            let groupId = groups.get(key);
            const old = await api.tabGroups.get(row.group.id).catch(() => null);
            if (!Number.isInteger(groupId) && old?.windowId === windowId) groupId = old.id;
            groupId = await api.tabs.group(
              Number.isInteger(groupId) ? { tabIds: [tab.id], groupId } : { tabIds: [tab.id] },
            );
            groups.set(key, groupId);
            if (old?.windowId !== windowId)
              await api.tabGroups.update(groupId, {
                title: row.group.title,
                color: row.group.color,
                collapsed: row.group.collapsed,
              });
          } catch {
            /* The page is restored even if its original group cannot be. */
          }
        }
      } catch {
        failed++;
      }
    }
    if (failed) batch.expiresAt = Date.now() + UNDO_DURATION;
    await save(
      batches.filter((item) =>
        item.tabs.some((row) => !['restored', 'not-closed'].includes(row.status)),
      ),
    );
    const restoredTabs = batch.tabs
      .filter((row) => row.status === 'restored' && Number.isInteger(row.restoredId))
      .map(({ originalId, restoredId, url }) => ({ originalId, restoredId, url }));
    return { count: restored, failed, restoredTabs, ...target };
  }
  async function group(ids, groupId, title) {
    const tabs = await liveTabs(ids);
    if (tabs.some((tab) => tab.pinned))
      throw new Error('Pinned tabs cannot join a group. Deselect or unpin them first.');
    if (Number.isInteger(groupId)) {
      const target = await api.tabGroups.get(groupId);
      for (const tab of tabs)
        if (tab.windowId !== target.windowId)
          await api.tabs.move(tab.id, { windowId: target.windowId, index: -1 });
      await api.tabs.group({ groupId, tabIds: tabs.map((tab) => tab.id) });
    } else {
      const name = String(title || '')
        .trim()
        .slice(0, 100);
      if (!name) throw new Error('Give the new group a name.');
      for (const windowId of new Set(tabs.map((tab) => tab.windowId))) {
        const id = await api.tabs.group({
          tabIds: tabs.filter((tab) => tab.windowId === windowId).map((tab) => tab.id),
        });
        await api.tabGroups.update(id, { title: name, color: 'green' });
      }
    }
    return { count: tabs.length };
  }
  async function folders() {
    if (!(await api.permissions.contains({ permissions: ['bookmarks'] })))
      throw new Error('Allow bookmark access to choose a folder.');
    const [tree, previous] = await Promise.all([
      api.bookmarks.getTree(),
      api.storage.local.get(['lastBookmarkFolderId', 'lastBookmarkSavedAt']),
    ]);
    return bookmarkFolders(tree, previous);
  }
  async function bookmark(ids, folderId, title) {
    const tabs = await liveTabs(ids);
    const allowed = await folders();
    if (!allowed.some((folder) => folder.id === folderId))
      throw new Error('Choose an available bookmark folder.');
    let parentId = folderId;
    if (String(title || '').trim())
      parentId = (await api.bookmarks.create({ parentId, title: title.trim().slice(0, 100) })).id;
    const existing = new Set((await api.bookmarks.getChildren(parentId)).map((item) => item.url));
    let count = 0,
      skipped = 0,
      failed = 0;
    for (const tab of tabs) {
      const url = tab.pendingUrl || tab.url;
      if (existing.has(url)) {
        skipped++;
        continue;
      }
      try {
        await api.bookmarks.create({ parentId, title: tab.title || url, url });
        existing.add(url);
        count++;
      } catch {
        failed++;
      }
    }
    if (count || skipped) await api.storage.local.set(savedBookmarkDestination(parentId));
    return { count, skipped, failed };
  }
  async function draftDestination(draft, options) {
    const available = await folders();
    const month = options?.monthlyArchive;
    if (month !== undefined) {
      if (
        typeof month !== 'string' ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
        options.closeAfterSave !== true
      )
        throw Error('Choose a valid month to bookmark and close these tabs.');
      if (draft.createdFolderId && month !== draft.monthlyArchive)
        throw Error(
          'This selection already has a bookmark destination. Retry the remaining pages there.',
        );
      if (!draft.createdFolderId) {
        const parent = available.find((folder) => folder.monthlyArchiveParent);
        if (!parent) throw Error('Chrome’s Other bookmarks folder is unavailable.');
        const archive = await childBookmarkFolder(api, parent.id, parent.archiveName);
        const folder = await childBookmarkFolder(api, archive.id, month);
        draft.folderId = folder.id;
        draft.createdFolderId = folder.id;
        draft.monthlyArchive = month;
        draft.title = '';
        draft.closeAfterSave = true;
        await saveBookmarkDraft(api, draft);
        return folder.id;
      }
    }
    const parentId = draft.createdFolderId || draft.folderId;
    if (!available.some((folder) => folder.id === parentId))
      throw Error('Choose an available bookmark folder.');
    if (!draft.createdFolderId && String(draft.title || '').trim()) {
      const folder = await api.bookmarks.create({
        parentId,
        title: draft.title.trim().slice(0, 100),
      });
      draft.createdFolderId = folder.id;
      await saveBookmarkDraft(api, draft);
      return folder.id;
    }
    return parentId;
  }
  async function bookmarkDraft(id, options) {
    const draft = await loadBookmarkDraft(api, id);
    if (!draft) throw Error('This saved selection was not found.');
    if (draft.state === 'complete') return draft.result;
    // Use the choices on the submitting page even when another chooser is open.
    if (options && options.monthlyArchive === undefined) {
      if (conflictsWithSavedFolder(draft, options))
        throw Error(
          'The bookmark destination changed in another chooser. Check the folder and try again.',
        );
      draft.folderId = options.folderId;
      draft.title = options.title;
    }
    const closeAfterSave = options?.closeAfterSave === true;
    const sessionKey = closeSessionKey(id);
    if (closeAfterSave && !(await api.storage.session.get(sessionKey))[sessionKey])
      throw Error(
        'These tabs came from an earlier session. Select them again to bookmark and close.',
      );
    const parentId = await draftDestination(draft, options);
    const existing = new Map(
      (await api.bookmarks.getChildren(parentId)).map((item) => [item.url, item.id]),
    );
    const created = new Set();
    const bookmarkCheck = async (url) => {
      const [item] = await api.bookmarks.get(existing.get(url)).catch(() => []);
      return item?.url === url && item.parentId === parentId;
    };
    let count = 0,
      skipped = 0,
      failed = 0;
    const remaining = [];
    const expectedUrls = new Map();
    const byUrl = Map.groupBy(draft.tabs, (tab) => tab.url);
    for (const [url, copies] of byUrl) {
      try {
        const alreadyBookmarked = existing.has(url);
        if (!alreadyBookmarked) {
          const bookmark = await api.bookmarks.create({
            parentId,
            title: copies[0].title || url,
            url,
          });
          existing.set(url, bookmark.id);
        }
        if (closeAfterSave) {
          if (!(await bookmarkCheck(url))) throw Error('Bookmark could not be verified.');
          for (const tab of copies)
            if (Number.isInteger(tab.tabId)) expectedUrls.set(tab.tabId, url);
        }
        if (!alreadyBookmarked) {
          count++;
          created.add(url);
        }
        skipped += alreadyBookmarked ? copies.length : copies.length - 1;
      } catch {
        failed += copies.length;
        remaining.push(...copies);
      }
    }
    const result = { count, skipped, failed };
    if (closeAfterSave) {
      const lostBookmarks = new Set();
      const closed = expectedUrls.size
        ? await performClose([...expectedUrls.keys()], {
            expectedUrls,
            bookmarkCheck: async (url) => {
              const verified = await bookmarkCheck(url);
              if (!verified) lostBookmarks.add(url);
              return verified;
            },
          })
        : { count: 0 };
      result.closed = closed.count;
      result.kept = draft.tabs.length - failed - closed.count;
      // A bookmark can move or disappear while Chrome is closing a long batch.
      // Keep those addresses in the draft so the user can save them again.
      for (const url of lostBookmarks) {
        const copies = byUrl.get(url);
        remaining.push(...copies);
        result.failed += copies.length;
        result.skipped -= created.has(url) ? copies.length - 1 : copies.length;
        if (created.has(url)) result.count--;
      }
      if (closed.batchId) (draft.closeBatches ??= []).push(closed.batchId);
    }
    draft.result = result;
    draft.state = result.failed ? 'pending' : 'complete';
    draft.tabs = remaining;
    await saveBookmarkDraft(api, draft, result.count || result.skipped ? parentId : null);
    if (!result.failed) await api.storage.session.remove(sessionKey);
    return result;
  }
  return {
    prepareClose,
    closeOne,
    closeSelected,
    closeDuplicates,
    close,
    undo,
    undoInfo,
    group,
    folders,
    bookmark,
    bookmarkDraft,
  };
}
