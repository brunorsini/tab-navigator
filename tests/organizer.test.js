import test from 'node:test';
import assert from 'node:assert/strict';
import {
  candidates,
  starterPath,
  suggestFolders,
  saveLibrary,
} from '../extension/lib/organizer.js';
test('old-tab preview excludes unknown dates and pins, groups duplicate URLs, and distinguishes intent', () => {
  const now = 200 * 86400000;
  const base = {
    url: 'https://www.youtube.com/watch?v=desk',
    title: 'Standing desk review',
    lastAccessed: 86400000,
    tabId: 1,
  };
  const pages = candidates(
    [
      base,
      { ...base, tabId: 2 },
      { ...base, url: 'https://new.example', lastAccessed: now },
      { ...base, url: 'https://pinned.example', pinned: true },
      { ...base, url: 'https://unknown.example', lastAccessed: 0 },
    ],
    90,
    now,
  );
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].ids, [1, 2]);
  assert.deepEqual(pages[0].path, ['To watch', 'Product reviews', 'Furniture']);
  assert.deepEqual(starterPath('Oak standing desk', 'https://shop.example/products/desk'), [
    'To buy',
    'Furniture',
  ]);
  assert.deepEqual(starterPath('Como criar agentes de IA', 'https://youtu.be/demo'), [
    'To watch',
    'AI tutorials',
  ]);
});
test('AI responses cannot add URLs or send malformed or unclassified rows outside the preview', async () => {
  const pages = candidates(
    [
      { tabId: 1, title: 'Geology lecture', url: 'https://youtu.be/1' },
      { tabId: 2, title: 'Notes', url: 'https://sample.example' },
    ],
    0,
  );
  let destroyed = 0;
  const model = {
    create: async () => ({
      clone: async () => ({
        prompt: async () =>
          JSON.stringify([
            { id: 1, path: ['Reference', 'GEology'] },
            { id: 200, path: ['To buy'] },
            { id: 0, path: ['To buy'] },
            { id: 1, path: ['bad/path'] },
          ]),
        destroy() {
          destroyed++;
        },
      }),
      destroy() {
        destroyed++;
      },
    }),
  };
  assert.deepEqual(
    await suggestFolders(
      model,
      pages,
      [['Reference', 'Geology']],
      new AbortController().signal,
      () => {},
    ),
    [
      ['To watch', 'Needs review'],
      ['Reference', 'Geology'],
    ],
  );
  assert.equal(destroyed, 2);
});
function bookmarkStore(beforeCreate = () => {}) {
  let id = 2;
  const parent = { id: '2', folderType: 'other', title: 'Other bookmarks', children: [] },
    nodes = new Map([['2', parent]]);
  const bookmarks = {
    getTree: async () => structuredClone([{ id: '0', children: [parent] }]),
    get: async (id) => [nodes.get(id)],
    getChildren: async (id) => structuredClone(nodes.get(id).children),
    create: async (spec) => {
      beforeCreate(spec);
      const item = { ...spec, id: String(++id), ...(spec.url ? {} : { children: [] }) };
      nodes.set(item.id, item);
      nodes.get(item.parentId).children.push(item);
      return structuredClone(item);
    },
  };
  return { bookmarks, parent, nodes };
}
test('a failed save can be retried without duplicating folders or bookmarks', async () => {
  let fail = true;
  const { bookmarks, parent, nodes } = bookmarkStore((spec) => {
    if (fail && spec.url?.endsWith('/b')) {
      fail = false;
      throw Error('busy');
    }
  });
  const pages = ['a', 'b'].map((key, i) => ({
    title: key,
    url: 'https://example.org/' + key,
    ids: [i],
    path: ['Reference', 'Geology'],
  }));
  await assert.rejects(saveLibrary({ bookmarks }, pages), /busy/);
  const result = await saveLibrary({ bookmarks }, pages);
  assert.equal(result.added, 1);
  assert.equal(result.verified.length, 2);
  assert.equal([...nodes.values()].filter((n) => n.url).length, 2);
  assert.equal(parent.children.length, 1);
  assert.equal(parent.children[0].title, 'Tab Terrier');
  assert.equal((await saveLibrary({ bookmarks }, pages)).added, 0);
});

test('an upgrade keeps the existing bookmark library and its saved addresses', async () => {
  const { bookmarks, parent } = bookmarkStore();
  const old = await bookmarks.create({ parentId: parent.id, title: 'Tab Navigator' });
  const page = { title: 'Trip', url: 'https://example.org/trip', ids: [14], path: ['Travel'] };
  await bookmarks.create({ parentId: old.id, title: page.title, url: page.url });
  const result = await saveLibrary({ bookmarks }, [page]);
  assert.equal(result.rootId, old.id);
  assert.equal(result.added, 0);
  assert.equal(parent.children.length, 1);
});

test('a chosen folder reuses only its direct bookmarks and can reuse a named subfolder', async () => {
  const { bookmarks, parent } = bookmarkStore();
  const page = { title: 'Trip', url: 'https://example.org/trip', ids: [14, 32], path: ['Travel'] };
  await bookmarks.create({ parentId: parent.id, title: page.title, url: page.url });
  const destination = { folderId: parent.id, subfolder: 'Weekend' };
  const first = await saveLibrary({ bookmarks }, [page], destination);
  assert.equal(first.added, 1);
  const [folder] = await bookmarks.get(first.rootId);
  assert.equal(folder.title, 'Weekend');
  assert.deepEqual(
    folder.children.map((item) => item.url),
    [page.url],
  );
  assert.equal((await saveLibrary({ bookmarks }, [page], destination)).added, 0);
  assert.equal((await saveLibrary({ bookmarks }, [page], { folderId: parent.id })).added, 0);
  assert.equal(parent.children.length, 2);
  assert.equal(folder.children.length, 1);
});

test('saving fails when the chosen folder is gone or a bookmark moves during verification', async () => {
  const { bookmarks, parent } = bookmarkStore();
  const page = { title: 'Trip', url: 'https://example.org/trip', ids: [14, 32], path: ['Travel'] };
  await assert.rejects(
    saveLibrary({ bookmarks }, [page], { folderId: 'gone' }),
    /no longer available/,
  );
  assert.equal(parent.children.length, 0);
  const get = bookmarks.get;
  bookmarks.get = async (id) => (await get(id)).map((item) => ({ ...item, parentId: 'elsewhere' }));
  await assert.rejects(
    saveLibrary({ bookmarks }, [page], { folderId: parent.id }),
    /moved or changed/,
  );
});
