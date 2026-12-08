const itemId = 'mnpjjfgmfjepgacgplefcjpanofdnmef';
const updateUrl = 'https://clients2.google.com/service/update2/crx';
const access = { origins: ['https://clients2.google.com/*'] };
const cacheKey = 'publicStoreVersion';
const refreshMs = 15 * 60_000;
const retryMs = 60_000;

function validVersion(version) {
  return (
    typeof version === 'string' &&
    /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(version) &&
    version.split('.').every((part) => Number(part) <= 65535) &&
    !/^0(\.0)*$/.test(version)
  );
}

export function versionStatus(localVersion, record) {
  if (!validVersion(record?.version))
    return {
      suffix: ' (Store unavailable)',
      mismatch: false,
      hint: 'Could not check the Chrome Web Store.',
    };
  // Chrome treats omitted trailing components as zero.
  const mismatch = localVersion.replace(/(\.0)+$/, '') !== record.version.replace(/(\.0)+$/, '');
  if (record.unavailable)
    return {
      suffix: ` (last known CWS ${record.version})`,
      mismatch,
      hint: `Last confirmed Chrome Web Store version ${record.version}. Could not refresh it.`,
    };
  return {
    suffix: mismatch ? ` (CWS ${record.version})` : '',
    mismatch,
    hint: mismatch
      ? `Local version ${localVersion}. Chrome Web Store version ${record.version}.`
      : `Version ${localVersion} matches the Chrome Web Store.`,
  };
}

async function publicVersion() {
  const url = new URL(updateUrl);
  url.search = new URLSearchParams({
    response: 'updatecheck',
    acceptformat: 'crx3',
    prodversion: (navigator.userAgent.match(/Chrom(?:e|ium)\/(\d+)/)?.[1] || '127') + '.0',
    x: `id=${itemId}&v=0&uc`,
  });
  const response = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw Error('Store unavailable');
  const xml = new DOMParser().parseFromString(await response.text(), 'application/xml');
  const version = xml
    .querySelector(`gupdate > app[appid="${itemId}"] > updatecheck[status="ok"]`)
    ?.getAttribute('version');
  if (!validVersion(version)) throw Error('Store version unavailable');
  return version;
}

async function checkedVersion(onChecking) {
  // A popup and Settings can open together. Share one result and one retry window.
  return navigator.locks.request(cacheKey, async () => {
    const previous = (await chrome.storage.local.get(cacheKey))[cacheKey];
    const remaining = previous?.nextCheck - Date.now();
    if (remaining > 0 && remaining <= refreshMs) return previous;
    onChecking(previous);
    let record;
    try {
      record = { version: await publicVersion(), nextCheck: Date.now() + refreshMs };
    } catch {
      record = {
        version: previous?.version || null,
        unavailable: true,
        nextCheck: Date.now() + retryMs,
      };
    }
    await chrome.storage.local.set({ [cacheKey]: record });
    return record;
  });
}

export async function showStoreVersion(label) {
  const version = chrome.runtime.getManifest().version;
  const link = label.tagName === 'A';
  const text = link ? `v${version}` : `VERSION ${version}`;
  function render(suffix = '', mismatch = false, hint = '') {
    label.textContent = text + suffix;
    label.classList.toggle('version-mismatch', mismatch);
    label.title = [hint, link ? `What's new in Tab Navigator ${version}` : '']
      .filter(Boolean)
      .join(' ');
    if (link) label.setAttribute('aria-label', label.title);
  }
  render();
  if ((await chrome.management.getSelf()).installType !== 'development') return;

  // A ZIP loaded manually may need a one-time grant for just Google's update host.
  const enable = document.createElement('button');
  enable.type = 'button';
  enable.className = 'version-check';
  enable.textContent = 'Check Store version';
  enable.title = 'Allow automatic version checks with the Chrome Web Store';
  enable.hidden = true;
  label.after(enable);
  let timer,
    busy = false;
  async function refresh() {
    if (busy || document.hidden) return;
    busy = true;
    clearTimeout(timer);
    let delay = retryMs;
    try {
      enable.hidden = await chrome.permissions.contains(access);
      if (!enable.hidden) {
        render('', false, 'Allow Store version checks to compare this local copy.');
        return;
      }
      const record = await checkedVersion((previous) => {
        const pending = versionStatus(version, { ...previous, unavailable: true });
        render(
          validVersion(previous?.version) ? pending.suffix : ' (checking CWS…)',
          pending.mismatch,
          'Checking the current Chrome Web Store version.',
        );
      });
      const { suffix, mismatch, hint } = versionStatus(version, record);
      render(suffix, mismatch, hint);
      delay = Math.max(1000, record.nextCheck - Date.now());
    } catch {
      render(' (Store unavailable)', false, 'Could not check the Chrome Web Store.');
    } finally {
      busy = false;
      if (enable.hidden) timer = setTimeout(refresh, delay);
    }
  }
  enable.addEventListener('click', async () => {
    if (await chrome.permissions.request(access).catch(() => false)) await refresh();
  });
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('online', refresh);
  chrome.permissions.onAdded.addListener(refresh);
  chrome.permissions.onRemoved.addListener(refresh);
  await refresh();
}
