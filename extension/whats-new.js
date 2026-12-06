import { applyTheme } from './lib/client.js';

const storage = globalThis.chrome?.storage?.local;
if (storage) {
  const { settings } = await storage.get('settings');
  applyTheme(settings?.theme);
}
