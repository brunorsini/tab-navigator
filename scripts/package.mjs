import assert from 'node:assert/strict';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { checkRelease, root, extension } from './check-release.mjs';

const { manifest, files } = await checkRelease();
const dist = join(root, 'dist');
await mkdir(dist, { recursive: true });
const stage = await mkdtemp(join(dist, '.package-'));
const name = `tab-navigator-${manifest.version}.zip`;
try {
  const storeManifest = { ...manifest };
  delete storeManifest.host_permissions;
  // Fixed file modes and ZIP timestamps make identical inputs reproducible.
  const timestamp = new Date('2000-01-01T00:00:00Z');
  for (const file of files) {
    const target = join(stage, file);
    await mkdir(dirname(target), { recursive: true });
    if (file === 'manifest.json') {
      await writeFile(target, JSON.stringify(storeManifest, null, 2) + '\n');
    } else {
      await copyFile(join(extension, file), target);
    }
    await chmod(target, 0o644);
    await utimes(target, timestamp, timestamp);
  }

  const archive = join(stage, name);
  execFileSync('zip', ['-q', '-X', archive, ...files], {
    cwd: stage,
    env: { ...process.env, TZ: 'UTC' },
  });
  execFileSync('unzip', ['-t', archive], { stdio: 'pipe' });
  const packaged = JSON.parse(
    execFileSync('unzip', ['-p', archive, 'manifest.json'], { encoding: 'utf8' }),
  );
  assert.deepEqual(packaged, storeManifest);
  assert(
    !Object.hasOwn(packaged, 'host_permissions'),
    'Store installs must keep website access optional.',
  );
  const digest = createHash('sha256')
    .update(await readFile(archive))
    .digest('hex');
  await writeFile(`${archive}.sha256`, `${digest}  ${name}\n`);
  await rename(archive, join(dist, name));
  await rename(`${archive}.sha256`, join(dist, `${name}.sha256`));
  console.log(`Packaged ${files.length} files: dist/${name}`);
  console.log(`SHA-256: ${digest}`);
} finally {
  await rm(stage, { recursive: true, force: true });
}
