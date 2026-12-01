export function duplicateAddress(tab) {
  const url = tab.url || '';
  // Preserve the complete address, including queries and fragments. An address
  // being left is no longer a reliable match for another open copy.
  return !tab.incognito && /^https?:\/\//i.test(url) && (!tab.pendingUrl || tab.pendingUrl === url)
    ? url
    : null;
}

export function duplicateGroups(tabs) {
  const byUrl = new Map();
  for (const tab of tabs) {
    const url = duplicateAddress(tab);
    if (!url) continue;
    if (!byUrl.has(url)) byUrl.set(url, []);
    byUrl.get(url).push(tab);
  }
  return [...byUrl]
    .filter(([, copies]) => copies.length > 1)
    .map(([url, copies]) => ({
      url,
      copies: copies.sort(
        (a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0) || a.tabId - b.tabId,
      ),
    }))
    .sort(
      (a, b) =>
        b.copies.length - a.copies.length ||
        (b.copies[0].lastAccessed || 0) - (a.copies[0].lastAccessed || 0) ||
        a.url.localeCompare(b.url),
    );
}

// Refresh page metadata without moving rows under a user's Keep/Close choices.
// Closed/navigated copies leave their old group; newly discovered copies append.
export function refreshDuplicateGroups(previous, tabs) {
  const pending = new Map(duplicateGroups(tabs).map((group) => [group.url, group]));
  const result = [];
  for (const old of previous) {
    const fresh = pending.get(old.url);
    if (!fresh) continue;
    pending.delete(old.url);
    const copies = new Map(fresh.copies.map((tab) => [tab.tabId, tab]));
    const ordered = [];
    for (const tab of old.copies) {
      if (copies.has(tab.tabId)) {
        ordered.push(copies.get(tab.tabId));
        copies.delete(tab.tabId);
      }
    }
    result.push({ ...fresh, copies: [...ordered, ...copies.values()] });
  }
  return [...result, ...pending.values()];
}

export function defaultClosures(groups, currentId) {
  return new Set(
    groups.flatMap((group) => {
      const newest = group.copies.reduce((latest, tab) =>
        (tab.lastAccessed || 0) > (latest.lastAccessed || 0) ? tab : latest,
      );
      return group.copies
        .filter(
          (tab) =>
            tab.tabId !== newest.tabId &&
            !tab.pinned &&
            !tab.audible &&
            !tab.active &&
            tab.tabId !== currentId,
        )
        .map((tab) => tab.tabId);
    }),
  );
}

export function searchDuplicateGroups(results, currentId) {
  return suggestedDuplicateGroups(
    results.filter((item) => item.kind === 'tab'),
    currentId,
  );
}

// Only the supplied tabs can be kept or closed. An in-use copy serves as
// the keeper even when a more recently visited inactive copy is available.
export function suggestedDuplicateGroups(tabs, currentId) {
  return duplicateGroups(tabs).map(({ url, copies }) => {
    const protectedCopies = copies.filter(
      (tab) => tab.pinned || tab.audible || tab.active || tab.tabId === currentId,
    );
    const keepIds = (protectedCopies.length ? protectedCopies : copies.slice(0, 1)).map(
      (tab) => tab.tabId,
    );
    const kept = new Set(keepIds);
    return {
      url,
      title: copies[0].title || url,
      count: copies.length,
      keepIds,
      closeIds: copies.filter((tab) => !kept.has(tab.tabId)).map((tab) => tab.tabId),
    };
  });
}

export function duplicateClosePlan(groups, closing, explicitlyMarked = new Map()) {
  return groups.flatMap(({ url, copies }) => {
    const keepIds = [],
      closeIds = [],
      protectedIds = [];
    let hasExplicitMark = false;
    for (const tab of copies) {
      if (!closing.has(tab.tabId)) {
        keepIds.push(tab.tabId);
        continue;
      }
      closeIds.push(tab.tabId);
      if (explicitlyMarked.get(tab.tabId) !== url) continue;
      hasExplicitMark = true;
      if (tab.pinned || tab.audible || tab.active) protectedIds.push(tab.tabId);
    }
    if (!closeIds.length) return [];
    const plan = { url, keepIds, closeIds };
    if (!keepIds.length) {
      return hasExplicitMark && closeIds.length >= 2 ? [{ ...plan, closeAll: true }] : [];
    }
    if (protectedIds.length) plan.protectedIds = protectedIds;
    return [plan];
  });
}

export function refreshClosures(previous, closing, groups, sourceId, explicitlyMarked = new Map()) {
  const choices = new Map(
    previous.map(({ url, copies }) => {
      const ids = new Set(copies.filter((tab) => closing.has(tab.tabId)).map((tab) => tab.tabId));
      const closeAll =
        ids.size === copies.length && copies.some((tab) => explicitlyMarked.get(tab.tabId) === url);
      return [url, { ids, closeAll }];
    }),
  );
  const next = new Set();
  for (const group of groups) {
    const prior = choices.get(group.url);
    const stillAll =
      prior?.closeAll &&
      group.copies.every((tab) => prior.ids.has(tab.tabId)) &&
      group.copies.some((tab) => explicitlyMarked.get(tab.tabId) === group.url);
    const marked = group.copies.filter(
      (tab) =>
        prior?.ids.has(tab.tabId) &&
        (stillAll ||
          explicitlyMarked.get(tab.tabId) === group.url ||
          (!tab.active && !tab.pinned && !tab.audible)),
    );
    // Suggest closures in new groups and retain a copy if the previous keeper vanished.
    if (!prior || (!stillAll && marked.length === group.copies.length)) {
      for (const id of defaultClosures([group], sourceId)) next.add(id);
    } else {
      for (const tab of marked) next.add(tab.tabId);
    }
  }
  return next;
}
