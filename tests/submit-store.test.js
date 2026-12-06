import assert from 'node:assert/strict';
import test from 'node:test';
import { submitStorePackage } from '../scripts/submit-store.mjs';

const id = 'mnpjjfgmfjepgacgplefcjpanofdnmef';
const item = `https://chromewebstore.googleapis.com/v2/publishers/test/items/${id}`;
const base = {
  version: '1.10.9',
  zip: Buffer.from('release'),
  publisher: 'test',
  token: 'test-token',
};
const revision = (state, crxVersion) => ({ state, distributionChannels: [{ crxVersion }] });
const live = { publishedItemRevisionStatus: revision('PUBLISHED', '1.10.8') };
const pending = { ...live, submittedItemRevisionStatus: revision('PENDING_REVIEW', '1.10.9') };

function rehearsal(replies) {
  const calls = [];
  const run = () =>
    submitStorePackage({
      ...base,
      wait: async () => {},
      request: async (url, options) => {
        calls.push({ url, ...options });
        const next = replies.shift();
        assert.ok(next, 'unexpected store call');
        return Response.json({ itemId: id, ...next });
      },
    });
  return { run, calls };
}

test('uploads our ZIP, waits for async verification, submits for all users and confirms the version', async () => {
  const { run, calls } = rehearsal([
    live,
    { uploadState: 'IN_PROGRESS' },
    live,
    { ...live, lastAsyncUploadState: 'SUCCEEDED' },
    live,
    { state: 'PENDING_REVIEW' },
    live,
    pending,
  ]);
  assert.match(await run(), /in review/);
  const posts = calls.filter((call) => call.method === 'POST');
  assert.equal(posts.length, 2);
  assert.equal(posts[0].url, item.replace('/v2/', '/upload/v2/') + ':upload');
  assert.equal(posts[0].body, base.zip);
  assert.equal(posts[1].url, item + ':publish');
  assert.deepEqual(JSON.parse(posts[1].body), {
    publishType: 'DEFAULT_PUBLISH',
    deployInfos: [{ deployPercentage: 100 }],
  });
});

test('reporting a current, superseded or pending release does not make any POSTs', async () => {
  for (const current of [
    pending,
    { publishedItemRevisionStatus: revision('PUBLISHED', '1.10.9') },
    { publishedItemRevisionStatus: revision('PUBLISHED', '1.10.10') },
  ]) {
    const { run, calls } = rehearsal([current]);
    await run();
    assert.equal(calls.length, 1);
  }
});

test('preserves other active submissions and in-progress uploads', async () => {
  for (const current of [
    { ...live, submittedItemRevisionStatus: revision('PENDING_REVIEW', '1.10.8.1') },
    { ...live, submittedItemRevisionStatus: revision('STAGED', '1.10.9') },
    { ...live, lastAsyncUploadState: 'IN_PROGRESS' },
  ]) {
    const { run, calls } = rehearsal([current]);
    await assert.rejects(run(), /Another/);
    assert.equal(calls.length, 1);
  }
});

test('never submits after a failed upload, ambiguous response or competing submission', async () => {
  const competing = { ...live, submittedItemRevisionStatus: revision('PENDING_REVIEW', '1.10.10') };
  for (const replies of [
    [{ uploadState: 'FAILED' }],
    [{ uploadState: 'SUCCEEDED' }],
    [{ uploadState: 'SUCCEEDED', crxVersion: '1.10.8' }],
    [{ itemId: 'wrong', uploadState: 'SUCCEEDED', crxVersion: '1.10.9' }],
    [{ uploadState: 'SUCCEEDED', crxVersion: '1.10.9' }, competing],
  ]) {
    const { run, calls } = rehearsal([live, ...replies]);
    await assert.rejects(run());
    assert.ok(calls.every((call) => !call.url.endsWith(':publish')));
  }
});
