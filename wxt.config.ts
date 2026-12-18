import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'wxt';

/**
 * Optional local-only RSA public key loaded from `GLOSSA_DEV_PUBLIC_KEY` (env or untracked `.env.local`)
 * to keep an unpacked development Extension ID stable on your own machine.
 * Never committed to git and never included in CI / release archives.
 */
function readLocalDevPublicKey(): string | undefined {
  if (process.env.CI === 'true' || process.argv.includes('zip')) return undefined;
  const fromEnv = process.env.GLOSSA_DEV_PUBLIC_KEY?.trim();
  if (fromEnv) return fromEnv;

  const envLocalPath = resolve(process.cwd(), '.env.local');
  if (!existsSync(envLocalPath)) return undefined;
  try {
    const content = readFileSync(envLocalPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const k = line.slice(0, eq).trim();
      if (k !== 'GLOSSA_DEV_PUBLIC_KEY') continue;
      const val = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      if (val) return val;
    }
  } catch {
    // Ignore unreadable .env.local
  }
  return undefined;
}

const DEV_PUBLIC_KEY = readLocalDevPublicKey();

export default defineConfig({
  srcDir: '.',
  entrypointsDir: 'entrypoints',
  publicDir: 'public',
  vite: () => ({
    build: {
      rolldownOptions: {
        onwarn(warning, warn) {
          if (warning.code === 'MODULE_LEVEL_DIRECTIVE') return;
          warn(warning);
        },
      },
    },
  }),
  manifest: {
    name: 'Glossa',
    short_name: 'Glossa',
    description:
      'Offline-first translator, dictionary, and vocabulary extension for Chinese, English, and Japanese.',
    ...(DEV_PUBLIC_KEY ? { key: DEV_PUBLIC_KEY } : {}),
    permissions: ['storage', 'unlimitedStorage', 'alarms', 'offscreen', 'tts', 'contextMenus', 'identity'],
    host_permissions: [
      'https://api.dictionaryapi.dev/*',
      'https://freedictionaryapi.com/*',
      'https://www.moedict.tw/*',
      'https://jotoba.de/*',
      'https://jisho.org/*',
      'https://*.wiktionary.org/*',
      'https://api.mymemory.translated.net/*',
    ],
    optional_host_permissions: [
      'https://*/*',
      'http://localhost/*',
      'http://127.0.0.1/*',
    ],
    options_ui: {
      page: 'settings.html',
      open_in_tab: true,
    },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self';",
    },
  },
});
