import { request, applyTheme, shortcutLabel } from './lib/client.js';
import { showStoreVersion } from './lib/store-version.js';
const $ = (id) => document.getElementById(id);
showStoreVersion($('settings-version')).catch(() => {});
const ORIGINS = ['http://*/*', 'https://*/*'];
let prefs;
let editingPreviewSites = false;
const status = (text) => {
  $('status').textContent = text;
};
function sync() {
  $('page-text').checked = prefs.pageText;
  $('tab-previews').checked = Boolean(prefs.tabPreviews);
  $('tab-previews').disabled = false;
  $('clear-tab-previews').disabled = !prefs.tabPreviews;
  if (!editingPreviewSites)
    $('preview-exclusions').value = (prefs.previewExcludedSites || []).join('\n');
  $('current-window').checked = prefs.currentWindow;
  $('theme').value = prefs.theme;
  applyTheme(prefs.theme);
}
async function save(patch) {
  try {
    prefs = await request('settings', { settings: patch });
    sync();
    status('Saved.');
  } catch (error) {
    sync();
    status(error.message);
    throw error;
  }
}
async function load() {
  try {
    const data = await request('snapshot');
    prefs = data.settings;
    sync();
    const labels = {
      _execute_action: 'Find a tab',
      'toggle-last': 'Jump to the last tab',
      'cycle-older': 'Cycle recent tabs forward',
      'cycle-newer': 'Cycle recent tabs backward',
    };
    $('shortcuts').replaceChildren();
    for (const name of Object.keys(labels)) {
      const command = data.commands.find((item) => item.name === name);
      const row = document.createElement('div');
      row.className = 'settings-row';
      const label = document.createElement('span');
      label.className = 'setting-name';
      label.textContent = labels[name];
      const value = document.createElement('span');
      value.className = 'shortcut-value';
      if (command?.shortcut)
        for (const key of shortcutLabel(command.shortcut).split(' ')) {
          const kbd = document.createElement('kbd');
          kbd.textContent = key;
          value.append(kbd);
        }
      else {
        value.classList.add('unassigned');
        value.textContent = 'Unassigned';
      }
      row.append(label, value);
      $('shortcuts').append(row);
    }
    $('shortcut-help').hidden = Object.keys(labels).every((name) =>
      data.commands.some((command) => command.name === name && command.shortcut),
    );
  } catch (error) {
    status(error.message);
  }
}
$('edit-shortcuts').addEventListener('click', () =>
  request('shortcuts').catch((error) => status(error.message)),
);
async function toggleWebsiteAccess(control, setting, origins) {
  const enabled = control.checked;
  control.disabled = true;
  try {
    if (enabled) {
      const granted = await chrome.permissions.request({ origins });
      if (!granted) {
        control.checked = false;
        status(
          setting === 'tabPreviews'
            ? 'Tab previews are off. Tabs will show their favicons.'
            : 'Website access was not granted. Title, URL, and group search still work.',
        );
        return;
      }
    }
    await save({ [setting]: enabled });
  } catch (error) {
    sync();
    status(error.message);
  } finally {
    control.disabled = false;
  }
}
$('page-text').addEventListener('change', (event) =>
  toggleWebsiteAccess(event.target, 'pageText', ORIGINS),
);
$('tab-previews').addEventListener('change', (event) =>
  toggleWebsiteAccess(event.target, 'tabPreviews', ['<all_urls>']),
);
$('preview-exclusions').addEventListener('input', () => {
  editingPreviewSites = true;
  $('save-preview-exclusions').disabled = false;
});
$('save-preview-exclusions').addEventListener('click', async () => {
  const field = $('preview-exclusions');
  const sites = field.value
    .split(/[\n,]+/)
    .map((site) => site.trim())
    .filter(Boolean);
  field.disabled = true;
  $('save-preview-exclusions').disabled = true;
  try {
    await save({ previewExcludedSites: sites });
    editingPreviewSites = false;
    sync();
    status('Preview exclusions saved.');
  } catch {
    $('save-preview-exclusions').disabled = false;
  } finally {
    field.disabled = false;
  }
});
$('clear-tab-previews').addEventListener('click', async () => {
  try {
    await request('clear-tab-previews');
    status('Tab previews cleared.');
  } catch (error) {
    status(error.message);
  }
});
$('current-window').addEventListener('change', () =>
  save({ currentWindow: $('current-window').checked }).catch(() => {}),
);
$('theme').addEventListener('change', () => save({ theme: $('theme').value }).catch(() => {}));
$('clear-context').addEventListener('click', async () => {
  try {
    await request('clear-context');
    status('Saved page excerpts cleared.');
  } catch (error) {
    status(error.message);
  }
});
window.addEventListener('focus', load);
await load();
