import { defineConfig } from 'wxt';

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
    permissions: ['storage', 'alarms', 'offscreen', 'tts', 'contextMenus'],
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
    commands: {
      'lookup-selection': {
        suggested_key: {
          default: 'Alt+D',
          mac: 'Alt+D',
        },
        description: 'Look up currently selected text in Glossa',
      },
    },
    options_ui: {
      page: 'settings.html',
      open_in_tab: true,
    },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self';",
    },
  },
});
