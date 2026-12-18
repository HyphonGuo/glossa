<p align="center">
  <img src="./assets/store/promo-marquee-1400x560.png" alt="Glossa — Offline-first dictionary, translator & vocabulary book for English, Chinese, and Japanese" width="100%" />
</p>

<h1 align="center">Glossa</h1>

<p align="center">
  <strong>Offline-first translator, dictionary, and vocabulary extension for Chrome &amp; Microsoft Edge (MV3)</strong><br />
  Crafted for <strong>English</strong>, <strong>Simplified Chinese (简体中文)</strong>, and <strong>Japanese (日本語)</strong> — zero API keys or accounts required.
</p>

---

## Features

- **Instant In-Page Popover (Shadow DOM + Top Layer)** — Select text on any webpage to trigger a floating Glossa icon or open the draggable lookup card immediately. Rendered inside an isolated Shadow DOM promoted to the browser's Top Layer so host-page CSS and `z-index` stacks never break layout.
- **Separate Dictionary & Translation Modes** — Switch seamlessly between rich word definitions (`Dict`) and phrase/sentence translation (`Trans`), with automatic language detection (including CJK/Kanji disambiguation), temporary per-hover source/target language switching, and one-click language swap.
- **Deep Linguistics for EN · 中文 · 日本語**
  - **English:** regular & irregular lemmatization, US/UK IPA phonetics, inflection forms, and native pronunciation audio plus `0.7×` slow TTS playback.
  - **Chinese (Simplified):** 5-tone color-coded Pinyin with Classic, Colorblind-Safe (Okabe–Ito), and Subtle palettes, plus client-side Simplified/Traditional normalization via `opencc-js`.
  - **Japanese:** recursive deinflection, Furigana ruby readings, inline SVG pitch accent graphs, and Kanji breakdown cards (on'yomi, kun'yomi, stroke count, grade, and meanings).
- **Offline-First Dictionaries Across All 9 Language Pairs** — Ships with bundled starter packs (`ECDICT Core` and `CC-CEDICT`) hydrated locally into IndexedDB. Download full open-source packs for all 9 EN/ZH/JA pairs plus shared enrichment packs (`Kanjium Pitch Accents`, `KANJIDIC2`, `English IPA`) inside a background Web Worker, or import custom **Yomitan `.zip`** dictionaries.
- **Private On-Device Translation & Customizable Routing** — Uses Chrome/Edge **Built-in AI** (`Translator` & `LanguageDetector`) on device with free online failover (`MyMemory`, `DictionaryAPI`, `FreeDictionaryAPI`, `Moedict`, `Jotoba`, `Jisho`, `Wiktionary`). Includes circuit breakers, TTL lookup caching, and per-pair provider priority ordering in Settings.
- **Toolbar Popup & Per-Site Controls** — Look up words or sentences anytime from the toolbar popup, switch languages on the fly, or pause Glossa on specific domains. Also supports right-click context-menu lookup.
- **Personal Vocabulary Book & Export** — Save words from any lookup with one click and review them in the master-detail Vocabulary workspace (`vocabulary.html`). Switch definition target languages dynamically without re-saving, filter by language, and import/export in **JSON**, **CSV** (UTF-8 BOM), or **Anki TSV**.
- **Optional Cross-Device Sync** — Sync saved vocabulary across devices via your own **Microsoft OneDrive AppFolder** (OAuth 2.0 PKCE, deterministic LWW + tombstone merge, no Glossa servers) and sync non-secret preferences via browser account sync (`chrome.storage.sync`).
- **Light, Dark & System Themes** — Azure Blue design system built with React 19, Base UI primitives, and Tailwind CSS v4.

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="./assets/store/screenshot-1-hover-dictionary.png" alt="Instant In-Page Dictionary Popover" />
      <p align="center"><sub><strong>In-Page Hover Dictionary</strong> — IPA, pronunciation audio, examples &amp; definitions</sub></p>
    </td>
    <td width="50%">
      <img src="./assets/store/screenshot-2-cjk-phonetics.png" alt="Chinese and Japanese Phonetics" />
      <p align="center"><sub><strong>CJK Linguistics</strong> — Furigana, SVG pitch accent, Kanji breakdown &amp; 5-tone Pinyin</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./assets/store/screenshot-3-translation-popup.png" alt="On-Device Translation and Toolbar Popup" />
      <p align="center"><sub><strong>On-Device Translation &amp; Popup</strong> — Built-in AI translation &amp; quick toolbar lookup</sub></p>
    </td>
    <td width="50%">
      <img src="./assets/store/screenshot-4-vocabulary.png" alt="Personal Vocabulary Book" />
      <p align="center"><sub><strong>Vocabulary Book</strong> — Master-detail word list, dynamic target switching &amp; Anki export</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="./assets/store/screenshot-5-offline-settings.png" alt="Offline Dictionary Packs and Settings" width="70%" />
      <p align="center"><sub><strong>Offline Dictionaries &amp; Settings</strong> — 9 language-pair packs, shared enrichments &amp; Yomitan ZIP import</sub></p>
    </td>
  </tr>
</table>

Store-ready promotional assets (24-bit RGB PNGs without alpha channel, ready for Chrome Web Store and Microsoft Edge Add-ons) are stored in [`assets/store/`](./assets/store/):

| Asset | Dimensions | Purpose |
| :--- | :--- | :--- |
| `logo-300x300.png` | `300 × 300` | Microsoft Edge Add-ons store logo (`1:1`) |
| `screenshot-1-hover-dictionary.png` … `screenshot-5-offline-settings.png` | `1280 × 800` | Chrome Web Store &amp; Edge Add-ons screenshots |
| `promo-small-440x280.png` | `440 × 280` | Small promotional tile |
| `promo-marquee-1400x560.png` | `1400 × 560` | Marquee / large promotional banner |

---

## Supported Offline Packs & Providers

All downloadable packs and user-imported Yomitan `.zip` archives are normalized at ingestion into provider-agnostic IndexedDB tables (`GlossaDB`), so lookups stay fast and consistent across every language pair.

### Offline Dictionary Catalog

| Pair | Pack | Source | Approx. Size | Entries | License |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `EN → ZH` | ECDICT Full | [`skywind3000/ECDICT`](https://github.com/skywind3000/ECDICT) | ~19 MB | ~770k | [MIT](https://github.com/skywind3000/ECDICT/blob/master/LICENSE) |
| `EN → EN` | Open English WordNet 2026 | [Open English WordNet](https://en-word.net/) | 9.4 MB | ~162k | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `EN → JA` | EJDict + Kaikki Wiktionary | [`kujirahand/EJDict`](https://github.com/kujirahand/EJDict) + [Kaikki](https://kaikki.org/) | 5.5 MB | ~70k | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) + [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `ZH → EN` | CC-CEDICT | [MDBG CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) | 4.0 MB | ~124k | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `ZH → ZH` | Moedict 汉语辞典 | [MOE / `g0v/moedict-data`](https://github.com/g0v/moedict-data) | ~16 MB | ~161k | [CC BY-ND 3.0 TW](https://creativecommons.org/licenses/by-nd/3.0/tw/) / [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `ZH → JA` | Kaikki Wiktionary | [Wiktionary / Kaikki](https://kaikki.org/) | 1.8 MB | ~50k | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `JA → EN` | JMdict Compact | [EDRDG](https://www.edrdg.org/) / [`yomidevs`](https://github.com/yomidevs/jmdict-yomitan) | 15.4 MB | ~210k | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) ([EDRDG Licence](https://www.edrdg.org/edrdg/licence.html)) |
| `JA → ZH` | Kaikki Wiktionary | [Wiktionary / Kaikki](https://kaikki.org/) | 8.3 MB | ~120k | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `JA → JA` | Kaikki Wiktionary | [Wiktionary / Kaikki](https://kaikki.org/) | 13.1 MB | ~100k | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

### Shared Enrichment Packs

| Pack | Source | Adds | License |
| :--- | :--- | :--- | :--- |
| **Kanjium Pitch Accents** (`1.1 MB`) | [Kanjium (Uros O.)](https://github.com/mifunetoshiro/kanjium) | Inline SVG Japanese pitch accent graphs across all JA dictionaries | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| **KANJIDIC2 Breakdown** (`0.7 MB`) | [EDRDG](https://www.edrdg.org/) / [`yomidevs`](https://github.com/yomidevs/jmdict-yomitan) | Kanji meanings, on'yomi/kun'yomi, stroke count &amp; grade | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) ([EDRDG Licence](https://www.edrdg.org/edrdg/licence.html)) |
| **English IPA Phonetics** (`2.7 MB`) | [Wiktionary / Kaikki](https://kaikki.org/) | US &amp; UK IPA transcriptions across all EN dictionaries | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

### Translation & Online Fallback Providers

- **Translation:** Chrome/Edge Built-in AI (`Translator` &amp; `LanguageDetector`, on-device) → `MyMemory` (free fallback).
- **Online Dictionaries:** `DictionaryAPI` (EN→EN + US/UK audio enrichment), `FreeDictionaryAPI`, `Moedict` (ZH→ZH), `Jotoba` (JA→EN/EN→JA), `Jisho` (JA→EN), and `Wiktionary` (`en`/`zh`/`ja`, sanitized plain-text parser).
- Per-pair routing chains and provider toggles can be customized under **Settings → Providers**.

---

## Installation

### Option 1: Install from GitHub Releases (Sideload)

1. Download the latest archive from the [Releases](https://github.com/HyphonGuo/glossa/releases) page:
   - **Chrome / Chromium:** `glossa-<version>-chrome.zip`
   - **Microsoft Edge:** `glossa-<version>-edge.zip`
2. Extract the zip to a permanent folder.
3. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
4. Click **Load unpacked** and select the extracted folder.

> **Note:** Sideload archives retain Glossa's fixed extension ID so local IndexedDB vocabulary, offline dictionary packs, and OneDrive OAuth redirect URIs remain stable across updates. Use the `*-store.zip` archives only for Chrome Web Store / Edge Add-ons submissions (where `manifest.key` is omitted).

### Option 2: Build from Source

Requires **Node.js 24+**. Built-in on-device translation requires **Google Chrome 138+** or **Microsoft Edge 148+** with the Web AI `Translator` API enabled.

```bash
git clone https://github.com/HyphonGuo/glossa.git
cd glossa
npm install

# Build for Chrome (.output/chrome-mv3) or Edge (.output/edge-mv3)
npm run build
npm run build:edge
```

Then open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click **Load unpacked**, and select `.output/chrome-mv3` (or `.output/edge-mv3`).

---

## Development

### Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start WXT dev server for Chrome with HMR |
| `npm run dev:edge` | Start WXT dev server for Microsoft Edge |
| `npm run build` | Production build for Chrome (`.output/chrome-mv3`) |
| `npm run build:edge` | Production build for Edge (`.output/edge-mv3`) |
| `npm run zip` | Package Chrome sideload archive (`.output/glossa-<version>-chrome.zip`) |
| `npm run zip:edge` | Package Edge sideload archive (`.output/glossa-<version>-edge.zip`) |
| `GLOSSA_STORE_RELEASE=1 npm run zip` | Package Chrome Web Store archive (strips dev `manifest.key`) |
| `GLOSSA_STORE_RELEASE=1 npm run zip:edge` | Package Edge Add-ons archive (strips dev `manifest.key`) |
| `npm run typecheck` | Run strict TypeScript typechecking (`tsc --noEmit`) |
| `npm test` | Run Vitest unit &amp; integration test suite |
| `npm run test:visual` | Run Playwright Chromium visual audit against `.output/chrome-mv3` |
| `npm run build:packs` | Rebuild bundled starter packs in `public/packs/` |
| `npm run build:icons` | Regenerate PNG extension icons in `public/icon/` |

### Project Structure

```text
glossa/
├── assets/store/           # Chrome Web Store & Edge Add-ons screenshots and promo tiles
├── entrypoints/
│   ├── background.ts       # MV3 service worker (orchestrator, Dexie, registry, sync, alarms)
│   ├── content/            # Selection listener & Shadow DOM Top Layer hover popover
│   ├── offscreen/          # Ephemeral offscreen host for Built-in AI & audio proxy
│   ├── popup/              # Toolbar quick-lookup popup
│   ├── vocabulary/         # Full-tab Vocabulary workspace & Anki/CSV/JSON export
│   └── settings/           # Full-tab Settings (General, Providers, Offline Packs, Sync)
├── public/
│   ├── icon/               # Extension icons (16, 32, 48, 128)
│   ├── packs/              # Bundled starter packs (ecdict-core, cedict-full)
│   └── THIRD_PARTY_NOTICES.txt # Bundled dictionary data licenses & attributions
├── scripts/                # Icon rasterizer & starter pack builder
├── src/
│   ├── core/               # Domain models, orchestrator, registry, circuit breaker, settings
│   ├── linguistics/        # Classifier, language detection, EN/JA deinflection, Pinyin, pitch, POS
│   ├── providers/          # Offline & online dictionary and translation providers + sanitizer
│   ├── storage/            # Dexie GlossaDB schema, offline catalog, pack worker, export/import
│   ├── sync/               # OneDrive PKCE provider, deterministic merge engine & sync manager
│   └── ui/                 # Shared React 19 + Base UI components, primitives & Azure Blue tokens
└── tests/                  # Vitest unit/integration tests & Playwright visual audit
```

---

## Privacy & Permissions

Glossa operates **local-first with no Glossa backend servers** (see [`PRIVACY.md`](./PRIVACY.md) for the full Privacy Policy):

- Vocabulary, offline dictionary packs, and lookup caches live strictly inside the extension's own IndexedDB (`GlossaDB`), never in host-page storage.
- Third-party API responses are stripped to plain text before rendering — zero raw HTML injection.
- OneDrive OAuth tokens are stored exclusively in `chrome.storage.local` and are never included in settings sync or vocabulary exports.

| Permission | Why It's Used |
| :--- | :--- |
| `storage`, `unlimitedStorage` | Persist settings, lookup cache, vocabulary, and multi-megabyte offline dictionary packs locally |
| `alarms` | Schedule periodic background OneDrive sync and cache cleanup without keeping the service worker awake |
| `offscreen` | Run Chrome/Edge Built-in AI APIs on restricted pages and proxy pronunciation audio when host CSP blocks media |
| `tts` | Speak words and phrases at normal (`1.0×`) or slow (`0.7×`) speed when dictionary audio isn't available |
| `contextMenus` | Provide right-click **"Look up with Glossa"** lookup |
| `identity` | Launch Microsoft OAuth 2.0 PKCE sign-in if you opt into OneDrive vocabulary sync |
| Optional host permissions | Requested on demand only when downloading upstream offline dictionary packs or connecting OneDrive |

---

## Data Attributions & Licensing

Glossa's extension source code is separate from the third-party dictionary datasets it bundles or downloads. Full license texts and attributions are shipped inside every packaged build in [`public/THIRD_PARTY_NOTICES.txt`](./public/THIRD_PARTY_NOTICES.txt) and linked directly from **Settings → Offline Dictionaries**.

- **Bundled starter packs:** `public/packs/ecdict-core.jsonl.gz` is derived from [ECDICT](https://github.com/skywind3000/ECDICT) ([MIT](https://github.com/skywind3000/ECDICT/blob/master/LICENSE)); `public/packs/cedict-full.jsonl.gz` is derived from [MDBG CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) and redistributed as gzipped JSONL under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- **JMdict & KANJIDIC2:** These files are the property of the [Electronic Dictionary Research and Development Group (EDRDG)](https://www.edrdg.org/) and are used in conformance with the [EDRDG General Dictionary Licence](https://www.edrdg.org/edrdg/licence.html) ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)).
- **Open English WordNet 2026:** Copyright © Open English WordNet team, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Wiktionary / Kaikki & Kanjium:** Licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) (Wiktionary contributors, [Kaikki.org](https://kaikki.org/), and [Kanjium](https://github.com/mifunetoshiro/kanjium) by Uros O.).
- **EJDict-hand:** Public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) ([`kujirahand/EJDict`](https://github.com/kujirahand/EJDict)).
- **Moedict (重編國語辭典修訂本):** Dictionary text © Ministry of Education, R.O.C. under [CC BY-ND 3.0 TW](https://creativecommons.org/licenses/by-nd/3.0/tw/) (JSON mirror by [`g0v/moedict-data`](https://github.com/g0v/moedict-data) under CC0). Glossa does not bundle or redistribute Moedict data; if selected, it is downloaded directly to the user's browser for local private lookup.
- **No endorsement:** None of the upstream dictionary projects or API providers endorse Glossa.

---

## License

Glossa's source code is licensed under the [MIT License](./LICENSE). Bundled starter dictionary data and optional user-downloaded dictionary packs remain subject to their respective upstream licenses (see [`public/THIRD_PARTY_NOTICES.txt`](./public/THIRD_PARTY_NOTICES.txt)).


