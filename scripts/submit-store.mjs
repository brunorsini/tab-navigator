import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const itemId = 'mnpjjfgmfjepgacgplefcjpanofdnmef';
const origin = 'https://chromewebstore.googleapis.com';

// Chrome compares one to four numeric components, padding missing components with zeros.
function versionNumber(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(value)) {
    throw new Error(`Invalid Chrome version: ${value}`);
  }
  const parts = value.split('.').map(Number);
  if (parts.some((part) => part > 65535) || parts.every((part) => part === 0)) {
    throw new Error(`Invalid Chrome version: ${value}`);
  }
  while (parts.length < 4) parts.push(0);
  return parts.reduce((total, part) => total * 65536n + BigInt(part), 0n);
}

function revisionVersions(revision) {
  const channels = revision.distributionChannels;
  if (!Array.isArray(channels) || !channels.length) {
    throw new Error(
      'The store did not identify the package version. Check the Developer Dashboard.',
    );
  }
  return channels.map((channel) => versionNumber(channel.crxVersion));
}

// Stop before upload if another release is under review. Reruns of the same release are harmless.
function existingSubmission(status, expected) {
  const current = status.publishedItemRevisionStatus;
  if (!current || current.state !== 'PUBLISHED') {
    throw new Error('The public listing is unavailable. Check the Developer Dashboard.');
  }
  const live = revisionVersions(current);
  if (live.some((v) => v > expected)) return 'A newer version is already published.';
  if (live.includes(expected)) return 'This version is already published.';

  const pending = status.submittedItemRevisionStatus;
  if (pending) {
    const versions = revisionVersions(pending);
    if (pending.state === 'PENDING_REVIEW' && versions.includes(expected)) {
      return 'This version is already in review.';
    }
    if (!['CANCELLED', 'REJECTED'].includes(pending.state) || versions.some((v) => v >= expected)) {
      throw new Error(
        `Another submission needs attention (${pending.state}). Check the Developer Dashboard.`,
      );
    }
  }
  return null;
}

export async function submitStorePackage({
  zip,
  version,
  publisher,
  token,
  request = fetch,
  wait = delay,
}) {
  const expected = versionNumber(version);
  if (!/^[\w-]+$/.test(publisher || '') || !token) {
    throw new Error('Set CWS_PUBLISHER_ID and CWS_ACCESS_TOKEN to submit this release.');
  }
  const name = `publishers/${publisher}/items/${itemId}`;
  const item = `${origin}/v2/${name}`;

  async function call(url, { method = 'GET', body, type } = {}) {
    const headers = { Authorization: `Bearer ${token}` };
    if (type) headers['Content-Type'] = type;
    const response = await request(url, {
      method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(
        `Chrome Web Store ${url.split(':').pop()} returned HTTP ${response.status}: ${error.error?.message || response.statusText}`,
      );
    }
    const result = await response.json();
    if (result.itemId !== itemId || (result.name && result.name !== name)) {
      throw new Error('Chrome Web Store returned an unrecognized item.');
    }
    return result;
  }

  const status = () => call(`${item}:fetchStatus`);
  const before = await status();
  const existing = existingSubmission(before, expected);
  if (existing) return existing;
  if (before.lastAsyncUploadState === 'IN_PROGRESS') {
    throw new Error('Another upload is being processed. Retry after it finishes.');
  }

  // Always upload this ZIP. An existing, unsubmitted draft has no verifiable version in fetchStatus.
  const upload = await call(`${origin}/upload/v2/${name}:upload`, {
    method: 'POST',
    body: zip,
    type: 'application/zip',
  });
  if (upload.crxVersion && upload.crxVersion !== version)
    throw new Error('The uploaded version differs from the release.');
  if (upload.uploadState === 'SUCCEEDED' && upload.crxVersion !== version) {
    throw new Error('The store did not confirm the uploaded version.');
  }
  let uploadState = upload.uploadState;
  for (let attempt = 0; uploadState === 'IN_PROGRESS' && attempt < 60; attempt++) {
    await wait(5000);
    const progress = await status();
    const submitted = existingSubmission(progress, expected);
    if (submitted) return submitted;
    // A just-accepted async upload can take a moment to appear in the status response.
    uploadState = progress.lastAsyncUploadState;
    if (!uploadState || uploadState === 'NOT_FOUND') uploadState = 'IN_PROGRESS';
  }
  if (uploadState !== 'SUCCEEDED') {
    throw new Error(
      `The upload has not completed successfully (${uploadState || 'unknown state'}). Check the Developer Dashboard before retrying.`,
    );
  }

  const ready = await status();
  const submitted = existingSubmission(ready, expected);
  if (submitted) return submitted;
  if (ready.lastAsyncUploadState === 'IN_PROGRESS') {
    throw new Error('A new upload started before submission. Check the Developer Dashboard.');
  }
  const published = await call(`${item}:publish`, {
    method: 'POST',
    type: 'application/json',
    body: JSON.stringify({
      publishType: 'DEFAULT_PUBLISH',
      deployInfos: [{ deployPercentage: 100 }],
    }),
  });
  if (!['PENDING_REVIEW', 'PUBLISHED'].includes(published.state)) {
    throw new Error(
      `Unexpected submission state: ${published.state}. Check the Developer Dashboard.`,
    );
  }
  for (const warning of published.warningInfo?.warnings || []) console.warn(warning.description);

  // publish returns a state, but only fetchStatus identifies the actual submitted version.
  for (let attempt = 0; attempt < 12; attempt++) {
    const confirmed = existingSubmission(await status(), expected);
    if (confirmed) return confirmed;
    await wait(5000);
  }
  throw new Error(
    'The store accepted the request but has not confirmed the release version. Check the Developer Dashboard.',
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [file, version] = process.argv.slice(2);
    if (!file || !version) throw new Error('Usage: node scripts/submit-store.mjs <zip> <version>');
    const manifest = JSON.parse(
      execFileSync('unzip', ['-p', resolve(file), 'manifest.json'], { encoding: 'utf8' }),
    );
    if (
      manifest.name !== 'Tab Terrier – Navigate & Organize Tabs' ||
      manifest.version !== version
    ) {
      throw new Error(
        'The ZIP must contain the Tab Terrier manifest at the requested release version.',
      );
    }
    const message = await submitStorePackage({
      zip: await readFile(file),
      version,
      publisher: process.env.CWS_PUBLISHER_ID,
      token: process.env.CWS_ACCESS_TOKEN,
    });
    console.log(`Tab Terrier ${version}: ${message}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
