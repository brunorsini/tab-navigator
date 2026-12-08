import assert from 'node:assert/strict';
import test from 'node:test';
import { showStoreVersion, versionStatus } from '../extension/lib/store-version.js';

test('a different public version is shown whether the local copy is ahead or behind', () => {
  for (const local of ['1.10.13', '1.10.9']) {
    const status = versionStatus(local, { version: '1.10.12' });
    assert.equal(status.mismatch, true);
    assert.equal(status.suffix, ' (CWS 1.10.12)');
    assert.match(status.hint, /Chrome Web Store/);
  }
});

test('equivalent Chrome versions keep the usual label, including omitted trailing zeros', () => {
  for (const [local, store] of [
    ['1.10.12', '1.10.12'],
    ['1.10.12', '1.10.12.0'],
    ['2.0.0.0', '2'],
  ]) {
    const status = versionStatus(local, { version: store });
    assert.equal(status.mismatch, false);
    assert.equal(status.suffix, '');
  }
});

test('a failed check distinguishes the last known version from an unknown version', () => {
  for (const local of ['1.10.12', '1.10.13']) {
    const status = versionStatus(local, { version: '1.10.12', unavailable: true });
    assert.equal(status.suffix, ' (last known CWS 1.10.12)');
    assert.equal(status.mismatch, local !== '1.10.12');
  }
  for (const version of [null, '', '0.0.0', '1.65536', '1.2 preview']) {
    const status = versionStatus('1.10.13', { version });
    assert.equal(status.mismatch, false);
    assert.equal(status.suffix, ' (Store unavailable)');
  }
});

test('normal and managed installs render the local version without accessing permissions, storage or the network', async (t) => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected Store lookup'));
  t.after(() => delete globalThis.chrome);
  for (const installType of ['normal', 'admin', 'sideload', 'other']) {
    globalThis.chrome = {
      runtime: { getManifest: () => ({ version: '1.10.13' }) },
      management: { getSelf: async () => ({ installType }) },
      get permissions() {
        assert.fail('Unexpected permission check');
      },
      get storage() {
        assert.fail('Unexpected cache access');
      },
    };
    const label = { tagName: 'SPAN', classList: { toggle() {} } };
    await showStoreVersion(label);
    assert.equal(label.textContent, 'VERSION 1.10.13');
  }
  assert.equal(network.mock.callCount(), 0);
});
