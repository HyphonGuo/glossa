# Glossa — Architecture & Technical Design Document

**Status:** Draft v1.2  
**Target Platforms:** Google Chrome (138+) & Microsoft Edge (148+), Manifest V3  
**Primary Languages:** Simplified Chinese (`zh-Hans`), English (`en`), Japanese (`ja`)  
**Tech Stack:** WXT · React 19 · `@base-ui/react` · `lucide-react` · TypeScript (strict) · Tailwind CSS (Azure Blue palette) · Dexie.js · `opencc-js` · `fflate`

---

## Table of Contents

1. [Product Vision & Scope](#1-product-vision--scope)
2. [Technology Stack & Repository Structure](#2-technology-stack--repository-structure)
3. [MV3 Process Topology & Messaging Architecture](#3-mv3-process-topology--messaging-architecture)
4. [Selection Analysis, Language Detection & Lookup Modes](#4-selection-analysis-language-detection--lookup-modes)
5. [Linguistics Engine (Deinflection & Normalization)](#5-linguistics-engine-deinflection--normalization)
6. [Canonical Domain Models & Provider Abstraction Layer](#6-canonical-domain-models--provider-abstraction-layer)
7. [Provider Stack & Language-Pair Routing Matrix](#7-provider-stack--language-pair-routing-matrix)
8. [Offline Dictionary Packaging & Yomitan Support](#8-offline-dictionary-packaging--yomitan-support)
9. [Saved Vocabulary & Local Storage](#9-saved-vocabulary--local-storage)
10. [Cross-Device Sync Architecture](#10-cross-device-sync-architecture)
11. [Hover Popover UX & Shadow DOM Isolation](#11-hover-popover-ux--shadow-dom-isolation)
12. [Security, Privacy & Manifest Permissions](#12-security-privacy--manifest-permissions)
13. [Performance Budgets & Testing Strategy](#13-performance-budgets--testing-strategy)
14. [Phased Implementation Roadmap](#14-phased-implementation-roadmap)

---

## 1. Product Vision & Scope

**Glossa** is an offline-first, privacy-respecting **translator, dictionary, and vocabulary** browser extension for **Chinese, English, and Japanese**.

### Core Design Principles

1. **Zero-Config Free Default:** Works out of the box with zero API keys or accounts using bundled offline core dictionaries (ECDICT Core + CC-CEDICT), Chrome/Edge Built-in AI (`Translator` & `LanguageDetector`), and free fallback providers.
2. **Accurate Dictionary & Translation Separation:** Single words open Dictionary mode (with lemmas, inflections, phonetics, pitch accent, tone-colored Pinyin, and monolingual definitions); phrases and sentences open Translation mode. When source and target share the same language, only Dictionary mode is available.
3. **Strict Provider Decoupling:** Every translation and dictionary engine conforms to strict canonical interfaces with declarative `configSchema` metadata, per-pair routing, circuit breakers, and cancellation.
4. **Offline-First & Portable Vocabulary:** Saved dictionary words and definitions live in IndexedDB (Dexie.js) with deterministic LWW/tombstone sync across `chrome.storage.sync`, GitHub Gist, or WebDAV, plus lossless JSON/CSV/Anki export.
5. **Security & Host-Page Hygiene:** Zero raw HTML injection from third-party APIs; BYOK keys remain local-only; Shadow DOM UI avoids breaking host pages.

### Explicit Non-Goals (v1)

- Full-page bilingual DOM translation/rewriting or webpage word underlining.
- Saving translated phrases/sentences, context sentences, or browsing URLs into vocabulary.
- Mandatory cloud backend or Glossa-hosted user accounts.
- OCR / image-based text lookup inside `<canvas>` or video frames.

---

## 2. Technology Stack & Repository Structure

### Chosen Stack

| Concern | Choice | Rationale |
| :--- | :--- | :--- |
| Extension Framework | **WXT** (MV3) | First-class `createShadowRootUi`, Vite HMR, typed entrypoints, automatic MV3 manifest generation for Chrome & Edge. |
| UI Runtime & Primitives | **React 19** + **`@base-ui/react`** + **`lucide-react`** | Full React ecosystem compatibility; shadcn-style Base UI primitives (`Select`, `Switch`) with first-class `ShadowRoot` portal support and zero CSS-in-JS runtime overhead. |
| Styling & Palette | **Tailwind CSS v4** (**Azure Blue** `#0078D4` / `#38A3FF` semantic tokens) | Cool azure-tinted neutral surfaces in Light & Dark modes (`src/ui/styles/tokens.css`); content-script stylesheet transforms `rem → px` and namespaces `--tw-* → --glossa-tw-*`. |
| Local Database | **Dexie.js** (IndexedDB) | Typed transactions, compound indexes, bulk chunked hydration for offline dictionaries, vocabulary, and caches. |
| Chinese S↔T | **`opencc-js`** | Client-side Simplified ↔ Traditional conversion for Moedict queries and `zh-Hans`/`zh-Hant` normalization. |
| Compression / Archives | **`fflate`** | Fast synchronous/async gzip/deflate and `.zip` streaming for offline dictionary packs, Yomitan imports, and sync shards. |
| Testing | **Vitest** + `fake-indexeddb` + **Playwright** | Fast unit/integration tests for linguistics/sync/orchestrator + real Chromium extension E2E tests. |

### UI Surfaces

1. **In-Page Content Script:** Shadow DOM floating selection popover with temporary language switcher/swap, dictionary/translation display, `[S]` save/unsave toggle (dictionary entries only), and header icons to open Vocabulary and Settings.
2. **Toolbar Popup (`popup.html`):** Compact instant lookup input, target language quick-switch, on-device AI model status/download button, current-site pause toggle, sync status pill, and links to Vocabulary and Settings.
3. **Vocabulary Page (`vocabulary.html`):** Dedicated full-tab saved word list with search, language filter, dictionary definitions, remove action, and JSON/CSV/Anki export + JSON import.
4. **Settings Page (`settings.html`, registered as `options_ui`):** Dedicated full-tab settings workspace for General options (default target language = Simplified Chinese `zh-Hans`), Providers & BYOK keys, Offline Dictionaries & Yomitan packs, and Cross-Device Sync.

### Repository Layout

```text
glossa/
├── docs/
│   └── DESIGN.md                     # This document
├── entrypoints/
│   ├── background.ts                 # MV3 Service Worker (Orchestrator, Dexie, Registry, Sync)
│   ├── content/
│   │   ├── index.ts                  # Selection listener, Shadow DOM mount, Highlighter
│   │   ├── popover/                  # Preact popover UI components (Shadow DOM)
│   │   └── highlighter.ts            # CSS Custom Highlight API saved-word scanner
│   ├── offscreen/
│   │   ├── index.html                # Ephemeral offscreen host (Built-in AI fallback + audio proxy)
│   │   └── main.ts
│   ├── popup/
│   │   ├── index.html                # Toolbar popup
│   │   └── main.tsx
│   └── dashboard/
│       ├── index.html                # Full-page Dashboard / Options app
│       └── main.tsx
├── src/
│   ├── core/
│   │   ├── models.ts                 # Canonical Domain Models (DictionaryEntry, TranslationResult, etc.)
│   │   ├── provider-types.ts         # TranslationProvider, DictionaryProvider, ConfigSchema
│   │   ├── registry.ts               # ProviderRegistry
│   │   ├── orchestrator.ts           # LookupOrchestrator (routing, failover, cache, abort)
│   │   ├── circuit-breaker.ts        # Sliding-window per-provider circuit breaker
│   │   ├── messaging.ts              # Typed MV3 RPC & streaming Port protocol
│   │   └── settings.ts               # Typed settings & local-only secret store
│   ├── linguistics/
│   │   ├── classifier.ts             # Single-word vs multi-word (Intl.Segmenter)
│   │   ├── lang-detect.ts            # Kanji ZH/JA disambiguator + LanguageDetector bridge
│   │   ├── deinflect-en.ts           # EN lemmatizer + ECDICT exchange resolver
│   │   ├── deinflect-ja.ts           # Yomitan-style recursive JA deinflector
│   │   ├── zh-normalizer.ts          # OpenCC S↔T + Pinyin tone parser
│   │   └── glossary-matcher.ts       # Aho-Corasick / Trie matcher for sentence highlighting
│   ├── providers/
│   │   ├── translation/
│   │   │   ├── builtin-ai.ts         # Chrome/Edge Built-in Translator bridge
│   │   │   ├── mymemory.ts           # MyMemory free fallback
│   │   │   ├── azure.ts              # BYOK Azure AI Translator (F0/S1)
│   │   │   ├── deepl.ts              # BYOK DeepL
│   │   │   └── openai-compat.ts      # BYOK OpenAI / OpenRouter / Ollama / LM Studio
│   │   └── dictionary/
│   │       ├── ecdict-offline.ts     # Offline ECDICT (IndexedDB)
│   │       ├── cedict-offline.ts     # Offline CC-CEDICT (IndexedDB)
│   │       ├── dictionaryapi-dev.ts  # dictionaryapi.dev (EN→EN + EN audio enrichment)
│   │       ├── freedictionaryapi.ts  # freedictionaryapi.com (EN→EN, ZH→EN fallback)
│   │       ├── moedict.ts            # Moedict + Cross-Strait (ZH→ZH)
│   │       ├── jotoba.ts             # Jotoba (JA→EN/ZH, furigana, pitch accent, kanji)
│   │       ├── jisho.ts              # Jisho fallback (JA→EN)
│   │       ├── wiktionary.ts         # Strict plain-text parser for en/zh/ja.wiktionary.org
│   │       └── yomitan-offline.ts    # User-imported Yomitan JSON packs (IndexedDB)
│   ├── storage/
│   │   ├── db.ts                     # Dexie.js GlossaDB schema & migrations
│   │   ├── vocabulary-repo.ts        # CRUD, tombstone, glossary index, FSRS helpers
│   │   ├── cache-repo.ts             # L1 LRU + L2 IndexedDB TTL lookup cache
│   │   ├── pack-manager.ts           # Core pack hydration, remote full packs, Yomitan importer
│   │   └── export-import.ts          # JSON, CSV, and Anki export/import
│   ├── sync/
│   │   ├── sync-types.ts             # SyncProvider interface & SyncEnvelope
│   │   ├── merge-engine.ts           # Tombstone + UTC LWW + tag set-union deterministic merge
│   │   ├── sync-manager.ts           # Debounced scheduler, alarms, conflict retry
│   │   ├── chrome-sync-provider.ts   # Tier 1: sharded + fflate compressed chrome.storage.sync
│   │   ├── gist-provider.ts          # Tier 2: GitHub Gist private sync
│   │   └── webdav-provider.ts        # Tier 2: WebDAV (Nextcloud / Jianguoyun / self-hosted)
│   └── ui/
│       ├── components/               # Shared Preact primitives (PhoneticBar, PitchSvg, PinyinTones, Badges)
│       ├── config-form.tsx           # Declarative ConfigSchema → Settings Form renderer
│       └── styles/                   # Tailwind configs (shadow-popover.css vs extension-pages.css)
├── public/
│   └── packs/                        # Bundled compressed core packs (ecdict-core.gz, cedict.gz)
├── scripts/
│   └── build-dict-packs.ts           # Build-time ETL from ECDICT & CC-CEDICT sources
└── tests/
    ├── unit/
    ├── integration/
    └── e2e/
```

---

## 3. MV3 Process Topology & Messaging Architecture

### Process & Data-Flow Diagram

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  Web Page (Arbitrary Origin: https://... or http://...)                    │
│  ┌──────────────────────────────────────────────────────────────────────┐  │
│  │ Content Script (Isolated World)                                      │  │
│  │  • Selection capture + contextSentence + <html lang>                 │  │
│  │  • Preact Shadow DOM Popover (createShadowRootUi, CSS isolated)      │  │
│  │  • CSS Custom Highlight API (saved/glossary word underlines)         │  │
│  │  • Window Built-in AI runner (HTTPS pages w/ user gesture download)  │  │
│  └──────────────────────────┬───────────────────────────────────────────┘  │
└─────────────────────────────┼──────────────────────────────────────────────┘
                              │ chrome.runtime.connect / sendMessage
                              │ (Typed RPC + Streaming + AbortController)
                              ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  Extension Origin (chrome-extension://<id>)                                │
│                                                                            │
│  ┌────────────────────────────────────┐   ┌─────────────────────────────┐  │
│  │ Background Service Worker          │   │ Offscreen Document          │  │
│  │  • LookupOrchestrator              │◄─►│ (ephemeral, on-demand)      │  │
│  │  • ProviderRegistry + CircuitBrk   │   │  • Built-in AI Window host  │  │
│  │  • Network fetch (bypasses CORS)   │   │    when model=='available'  │  │
│  │  • Dexie.js (GlossaDB IndexedDB)   │   │    & page is HTTP/blocked   │  │
│  │  • SyncManager + chrome.alarms     │   │  • Audio playback fallback  │  │
│  └──────────┬─────────────────────────┘   └─────────────────────────────┘  │
│             │                                                              │
│             ├──► IndexedDB (GlossaDB): vocabulary, ecdict, cedict,         │
│             │    yomitan_*, lookup_cache, dictionary_packs, sync_meta      │
│             ├──► chrome.storage.local: settings, glossa_secrets (BYOK)     │
│             ├──► chrome.storage.session: circuit breaker states, tab hints │
│             └──► chrome.storage.sync: Tier 1 compressed vocabulary shards  │
│                                                                            │
│  ┌──────────────────────────────┐   ┌───────────────────────────────────┐  │
│  │ Toolbar Popup (Window)       │   │ Full-Page Dashboard (Window)      │  │
│  │  • Quick lookup              │   │  • Wordbook / Glossary / FSRS     │  │
│  │  • Built-in AI download UI   │   │  • Provider Config & Pack Manager │  │
│  │  • Site toggle / Sync badge  │   │  • Sync & Export / Import         │  │
│  └──────────────────────────────┘   └───────────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────────────┘
```

### Architectural Invariants

1. **Single IndexedDB Origin:** All persistent data (`GlossaDB`) lives strictly in the `chrome-extension://<id>` origin. Content scripts never touch host-page IndexedDB; they issue typed RPC requests to the Background Service Worker so user vocabulary, offline dictionaries, and caches work consistently across every domain and never leak into page storage.
2. **Service Worker Ephemerality:** MV3 Service Workers terminate after ~30s of inactivity. Therefore:
   - Circuit breaker states and per-tab language override hints are persisted in `chrome.storage.session`.
   - Periodic sync uses `chrome.alarms`, never `setInterval`.
   - Dexie database connections open lazily and handle `onclose`/reconnect cleanly.
   - In-flight `AbortController` map is scoped to active requests/Ports; disconnecting a Port (e.g., tab closed or popover dismissed) immediately triggers `abort()`.
3. **Typed Messaging & Streaming Protocol:**
   - **Unary RPC (`chrome.runtime.sendMessage`)** for quick operations: vocabulary CRUD, glossary scan terms for highlighter, settings read/write, pack status, sync trigger.
   - **Long-Lived Port (`chrome.runtime.connect({ name: 'glossa-lookup' })`)** for lookups:
     - Client sends `{ type: 'LOOKUP_START', requestId, payload: LookupRequest }`.
     - Background emits ordered events:
       1. `LOOKUP_GLOSSARY_MATCH` (<5ms instant custom override if present)
       2. `LOOKUP_PARTIAL` (e.g., offline ECDICT entry before online audio URL arrives, or streaming translation chunk)
       3. `LOOKUP_COMPLETE` (final merged `LookupResponse`)
       4. `LOOKUP_ERROR` (structured error code + failover metadata)
     - Client sends `{ type: 'LOOKUP_CANCEL', requestId }` whenever selection changes or popover closes; Background aborts the matching `AbortController`.

---

## 4. Selection Analysis, Language Detection & Lookup Modes

### 4.1 Text Extraction & Context Capture

When the user selects text on a page (mouse-up, double-click, or keyboard shortcut):

1. Capture `rawText = selection.toString()`.
2. Ignore empty selections, whitespace-only selections, or selections inside password fields.
3. Extract `contextSentence` (up to 300 characters surrounding the selection within the nearest block ancestor `<p>`, `<li>`, `<div>`, `<td>`, `<blockquote>`) trimmed cleanly to sentence boundaries using `Intl.Segmenter(hintLang, { granularity: 'sentence' })`.
4. Capture `pageLang` from the closest ancestor `[lang]` attribute falling back to `document.documentElement.lang` and `<meta http-equiv="content-language">`.
5. Capture `sourceUrl` (stripped of sensitive auth fragments if saving) and `document.title`.

### 4.2 Single-Word vs. Multi-Word Classification (`Intl.Segmenter`)

```typescript
export interface SelectionClassification {
  normalizedText: string;
  initialMode: 'dictionary' | 'translation';
  scriptProfile: ScriptProfile;
  wordCount: number;
  reason: 'single_word' | 'inflected_cjk_word' | 'multi_word' | 'sentence_punctuation' | 'length_limit';
}
```

**Deterministic Classification Pipeline:**

1. **Sanitize edges:** Strip leading/trailing quotes, brackets, zero-width spaces, and outer punctuation (`"word."` → `word`), preserving internal hyphens/apostrophes (`well-known`, `don't`).
2. **Hard guards for Translation Mode:**
   - Contains line breaks (`\n`) or internal sentence-ending punctuation (`. `, `?`, `!`, `。`, `？`, `！`, `；`).
   - Exceeds length threshold: `> 32` characters for Latin, `> 10` characters for CJK/Kana.
3. **Script profiling:** Count character classes: Latin, Han (`\p{Script=Han}`), Hiragana (`\p{Script=Hiragana}`), Katakana (`\p{Script=Katakana}`), digits, punctuation.
4. **Word segmentation via `Intl.Segmenter(locale, { granularity: 'word' })`:**
   - Filter segments where `segment.isWordLike === true`.
   - **English (`en`):**
     - `wordLike.length === 1` → **Dictionary mode** (note: treat hyphenated compounds like `state-of-the-art` and contractions like `can't` as single tokens before counting).
     - `wordLike.length >= 2` → **Translation mode** (with 1-click toggle to Dictionary mode for phrasal verbs/idioms such as `give up`).
   - **Chinese (`zh`):**
     - Segment with `Intl.Segmenter('zh', { granularity: 'word' })`.
     - If `wordLike.length === 1` OR (`charLen <= 4` and text matches a 4-character idiom/chengyu or offline CC-CEDICT headword) → **Dictionary mode**.
     - Otherwise → **Translation mode**.
   - **Japanese (`ja`):**
     - Segment with `Intl.Segmenter('ja', { granularity: 'word' })`.
     - `Intl.Segmenter('ja')` often splits inflected Japanese predicates into stem + auxiliary morphemes (e.g., `食べさせられた` → `食べ` + `させ` + `られ` + `た`).
     - Rule: If `wordLike.length === 1` → **Dictionary mode**. If `wordLike.length > 1` AND `charLen <= 10` AND no clause-breaking particles (`は`, `が`, `を`, `に`, `で`, `と`, `へ`, `から`, `まで`) divide two independent phrases AND `deinflectJa(text)` produces a valid deinflection chain → **Dictionary mode**.
     - Otherwise → **Translation mode**.

### 4.3 Kanji-Only Disambiguation (`zh` vs `ja`)

Selections consisting exclusively of Han characters (e.g., `勉強`, `手紙`, `大丈夫`, `経済`, `信息`) are inherently ambiguous between Chinese and Japanese. Glossa resolves this via a weighted multi-signal classifier:

| Priority | Signal | Inspection Target | Weight / Rule |
| :---: | :--- | :--- | :--- |
| 1 | **Explicit Tab/Domain Override** | User previously flipped `ZH ↔ JA` chip in this tab | `+0.60` soft prior (overridable by strong script clues) |
| 2 | **Surrounding Kana Presence** | `contextSentence` contains Hiragana or Katakana | `+0.90` toward `ja` (strongest signal; Chinese prose virtually never contains kana) |
| 3 | **Script-Exclusive Han Variants** | Selection + `contextSentence` checked against curated tables of Simplified-only Hanzi (e.g., `这`, `为`, `说`, `图`, `经`, `电`) vs. Japanese-only Shinjitai (e.g., `図`, `駅`, `広`, `払`, `込`, `働`, `枠`, `辻`) | `+0.75` toward `zh` or `ja` |
| 4 | **Chinese-Specific Particles & Punctuation** | `contextSentence` contains `的`/`了`/`吗`/`呢`/`《》` vs Japanese `「」` + kana | `+0.45` toward `zh` |
| 5 | **Chromium `LanguageDetector` API** | Run `detector.detect(contextSentence)` (NOT isolated 2-char selection!) when available & `confidence >= 0.55` | `+0.50 * confidence` toward `zh` or `ja` |
| 6 | **Document `<html lang>`** | Nearest `[lang]` / `<html lang>` (`ja*` vs `zh*`) | `+0.35` (intentionally lower than script clues because many sites set `lang="en"` on CJK pages) |
| 7 | **Tie-breaker** | If `targetLang` is `zh-*`, slightly prefer `ja` when both exist and user studies Japanese; otherwise default to `zh` | Always expose 1-click **`ZH | JA`** toggle chip in popover header |

### 4.4 Target Language, Monolingual Mode & Mode Fallback

- **Configurable `targetLang`:** Defaults to Simplified Chinese (`'zh-Hans'`); configurable in Extension Options to `'zh-Hans'`, `'zh-Hant'`, `'en'`, or `'ja'`.
- **Temporary Hover Language Switching & Swap:** Inside the hover popover header, users can pick any source or target language (`Source ▾ ⇄ Target ▾`), click **`⇄`** to swap source and target instantaneously, or click **`↺`** to reset—strictly scoped to the active hover session without modifying the saved default target language in Extension Options.
- **Same-language Dictionary-Only Rule (`baseLang(sourceLang) === baseLang(targetLang)`):**
  - Only **Dictionary mode (monolingual)** is available (`zh → zh`, `en → en`, `ja → ja`). Translation mode is disabled in UI and enforced in `LookupOrchestrator`.
  - Special case: `zh-Hant` source with `zh-Hans` target (or vice versa) displays monolingual Chinese definitions normalized to the target script via OpenCC.
- **Bilingual vs. Monolingual Inferred From Language Selectors:**
  - Bilingual (`sourceLang !== targetLang`) vs. Monolingual (`baseLang(sourceLang) === baseLang(targetLang)`) is always inferred directly from the header's Source & Target language selectors—no separate Bilingual/Monolingual tab bar or `中 | 日` toggle bar is needed.
- **Dictionary Missing Entry:**
  - If Dictionary mode finds zero entries across all providers in the pair's chain, Glossa stays in Dictionary mode and renders a clear not-found state with a manual **"Switch to Translation"** button (when source and target languages differ), rather than auto-translating.
  - A persistent **1-click Mode Toggle (`Dict` ⇄ `Trans`)** remains in the popover header whenever source and target languages differ.

---

## 5. Linguistics Engine (Deinflection & Normalization)

All linguistics routines execute locally in pure TypeScript with zero network latency.

### 5.1 English Lemmatization (`deinflect-en.ts`)

1. **ECDICT Reverse Exchange Index:** During offline pack build, ECDICT's `exchange` column (`p:` past, `d:` past participle, `i:` present participle, `3:` 3rd-person singular, `r:` comparative, `t:` superlative, `s:` plural, `0:` lemma) is indexed directly so irregular forms (`went → go`, `children → child`, `better → good`, `mice → mouse`) resolve in O(1) with exact grammatical tags.
2. **Rule-Based Morphological Fallback:** When offline ECDICT is unavailable or misses a neologism/inflected form, apply ordered suffix rules (`-ies → -y`, `-ied → -y`, `-ves → -f/-fe`, doubled-consonant `-ing`/`-ed`/`-er`/`-est` like `running → run`, `-es`, `-s`, `-ed`, `-ing`) returning ranked candidates with `InflectionInfo`.

### 5.2 Japanese Recursive Deinflector (`deinflect-ja.ts`)

Implements a **Yomitan-compatible rule-based recursive deinflector**:

- **Rule Table:** Encodes conjugation rules grouped by grammar categories (`godan / v5*`, `ichidan / v1`, `suru / vs`, `kuru / vk`, `i-adjective / adj-i`, `auxiliary`) with `(kanaIn, kanaOut, rulesInMask, rulesOutMask, reason)`.
- **Recursive Search:** Given surface text (e.g., `食べさせられなかった`), breadth-first expands deinflection paths up to depth 8, tracking bitmask POS compatibility (`rulesIn & rulesOut !== 0`) and accumulating human-readable reason chains:
  ```text
  食べさせられなかった
    → 食べさせられない (past)
    → 食べさせられる (negative)
    → 食べさせる (passive / potential)
    → 食べる (causative)  [rules: v1]
  ```
- **Dictionary Validation:** Candidate lemmas are intersected against dictionary results (Yomitan offline pack, Jotoba, Jisho), filtering out invalid candidates whose dictionary POS doesn't match the deinflector's expected rule bitmask.
- **Kana Normalization:** Supports Katakana ↔ Hiragana variant queries (e.g., `タバコ` ↔ `たばこ`) and renders Furigana ruby pairs (`[走|はし]る` → structured `FuriganaSegment[]`).

### 5.3 Chinese Script Normalization & Pinyin Parser (`zh-normalizer.ts`)

- **Bidirectional S↔T (`opencc-js`):**
  - `toTraditional(text)` (`cn → tw` / `t`) used before querying Moedict or matching Traditional CC-CEDICT entries.
  - `toSimplified(text)` (`tw → cn`) used to present Moedict/CC-CEDICT entries cleanly when `targetLang === 'zh-Hans'`.
- **Pinyin Tone Parser:**
  - Converts numbered Pinyin (`zhong1 guo2`, `lv3 xing2`, `de5`) into tone-marked Unicode syllables (`zhōng`, `guó`, `lǚ`, `xíng`, `de`) with per-syllable tone numbers (`1 | 2 | 3 | 4 | 5`) so the UI renders tone-colored spans without runtime regex hacks.

---

## 6. Canonical Domain Models & Provider Abstraction Layer

### 6.1 Canonical Domain Models (`src/core/models.ts`)

```typescript
export type LangCode = 'en' | 'zh-Hans' | 'ja' | 'auto';
export type ConcreteLang = Exclude<LangCode, 'auto'>;
export type BaseLang = 'en' | 'zh' | 'ja';
export type LookupMode = 'dictionary' | 'translation';

export interface PinyinSyllable {
  text: string;          // e.g., "zhōng"
  tone: 1 | 2 | 3 | 4 | 5;
}

export interface PitchAccentPart {
  mora: string;          // e.g., "は"
  high: boolean;         // true = H pitch, false = L pitch
  dropAfter?: boolean;   // true if downstep kernel occurs after this mora
}

export interface PitchAccent {
  pattern?: number;      // e.g., 0 (heiban), 1 (atamadaka), 2+ (nakadaka/odaka)
  parts: PitchAccentPart[];
}

export interface FuriganaSegment {
  base: string;          // e.g., "食"
  ruby?: string;         // e.g., "た"
}

export interface Phonetic {
  system: 'ipa' | 'pinyin' | 'zhuyin' | 'kana' | 'romaji';
  text: string;
  region?: 'us' | 'uk' | 'cn' | 'tw' | 'jp';
  audioUrl?: string;     // validated https:// URL only
  pinyinSyllables?: PinyinSyllable[];
  pitchAccents?: PitchAccent[];
}

export interface InflectionInfo {
  surface: string;       // e.g., "食べさせられた" or "ran"
  lemma: string;         // e.g., "食べる" or "run"
  tags: string[];        // e.g., ["causative", "passive", "past"]
}

export interface ProficiencyBadge {
  scale:
    | 'oxford'
    | 'collins'
    | 'cet4'
    | 'cet6'
    | 'ielts'
    | 'toefl'
    | 'gre'
    | 'gaokao'
    | 'zhongkao'
    | 'jlpt'
    | 'hsk'
    | 'common'
    | 'freq';
  label: string;         // e.g., "Oxford 3000", "JLPT N3", "Collins ★★★★"
  rank?: number;
}

export interface ExampleSentence {
  source: string;        // plain text only
  translation?: string;  // plain text only
  furigana?: FuriganaSegment[];
}

export interface Sense {
  id: string;
  partOfSpeech: string;  // normalized POS label, e.g., "noun", "v1", "形容词"
  glosses: string[];     // plain text definitions (NEVER raw HTML)
  examples?: ExampleSentence[];
  synonyms?: string[];
  antonyms?: string[];
  tags?: string[];       // register/domain: "formal", "archaic", "computing"
}

export interface KanjiSummary {
  literal: string;
  meanings: string[];
  jlpt?: number;
  grade?: number;
  strokeCount?: number;
  onyomi: string[];
  kunyomi: string[];
}

export interface DictionaryEntry {
  headword: string;
  reading?: string;
  furigana?: FuriganaSegment[];
  variants?: string[];   // e.g., Traditional/Simplified counterpart or kanji variants
  sourceLang: ConcreteLang;
  targetLang: ConcreteLang;
  mode: 'bilingual' | 'monolingual';
  phonetics: Phonetic[];
  inflection?: InflectionInfo;
  badges: ProficiencyBadge[];
  senses: Sense[];
  kanji?: KanjiSummary[];
  providerId: string;
  providerLabel: string;
  sourceLocality: 'offline' | 'on-device-ai' | 'cloud';
  attribution?: string;
  fetchedAt: number;     // UTC epoch ms
}

export interface GlossarySpanMatch {
  itemId: string;
  term: string;
  customDefinition: string;
  start: number;         // UTF-16 code unit offset in sourceText
  end: number;
}

export interface TranslationResult {
  sourceText: string;
  translatedText: string;
  detectedSourceLang: ConcreteLang;
  targetLang: ConcreteLang;
  providerId: string;
  providerLabel: string;
  sourceLocality: 'on-device-ai' | 'cloud';
  alternatives?: string[];
  glossaryMatches: GlossarySpanMatch[];
  isPartial?: boolean;
  fetchedAt: number;
}
```

### 6.2 Declarative `ConfigSchema` & Provider Interfaces (`src/core/provider-types.ts`)

Every provider exposes a declarative `configSchema` so the Dashboard renders provider configuration forms dynamically, validates values uniformly, and automatically separates `secret: true` fields into local-only storage.

```typescript
export type ConfigFieldType = 'string' | 'secret' | 'url' | 'number' | 'boolean' | 'select';

export interface ConfigFieldSchema {
  key: string;
  label: string;
  type: ConfigFieldType;
  required?: boolean;
  defaultValue?: string | number | boolean;
  placeholder?: string;
  helpText?: string;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  /** When true, stored exclusively in chrome.storage.local (glossa_secrets), never synced/exported */
  secret?: boolean;
}

export interface ProviderHealth {
  ok: boolean;
  status: 'ready' | 'downloadable' | 'downloading' | 'unconfigured' | 'degraded' | 'unavailable';
  latencyMs?: number;
  message?: string;
}

export interface ProviderContext {
  config: Record<string, unknown>;
  secrets: Record<string, string>;
  signal: AbortSignal;
  onChunk?: (partialText: string) => void;
}

export interface BaseProvider {
  readonly id: string;
  readonly name: string;
  readonly kind: 'translation' | 'dictionary';
  readonly locality: 'offline' | 'on-device-ai' | 'cloud';
  readonly requiresApiKey: boolean;
  readonly configSchema: ConfigFieldSchema[];
  supportsPair(sourceLang: ConcreteLang, targetLang: ConcreteLang): boolean;
  healthCheck(ctx: ProviderContext): Promise<ProviderHealth>;
}

export interface TranslationRequest {
  text: string;
  sourceLang: LangCode;
  targetLang: ConcreteLang;
  contextSentence?: string;
  glossaryHints?: Array<{ term: string; translation: string }>;
}

export interface TranslationProvider extends BaseProvider {
  readonly kind: 'translation';
  readonly supportsStreaming: boolean;
  translate(req: TranslationRequest, ctx: ProviderContext): Promise<TranslationResult>;
}

export interface DictionaryRequest {
  word: string;
  candidates?: InflectionInfo[];   // pre-computed EN/JA/ZH lemma candidates
  sourceLang: ConcreteLang;
  targetLang: ConcreteLang;
  mode: 'bilingual' | 'monolingual';
}

export interface DictionaryProvider extends BaseProvider {
  readonly kind: 'dictionary';
  /** Optional audio/phonetic enrichment capability (e.g., dictionaryapi.dev for EN→ZH) */
  readonly enrichmentOnly?: boolean;
  lookup(req: DictionaryRequest, ctx: ProviderContext): Promise<DictionaryEntry[]>;
}
```

### 6.3 `ProviderRegistry`, `LookupOrchestrator` & Circuit Breaker

#### `ProviderRegistry`
- Registers all built-in offline, on-device AI, and cloud providers at startup.
- Resolves enabled providers for `(kind, sourceLang, targetLang)` ordered by user-configured pair priority (falling back to the default routing matrix).
- Injects non-secret `config` from settings and `secrets` from `chrome.storage.local` strictly inside the Background Service Worker before invoking a provider.

#### `LookupOrchestrator` Execution Pipeline

```text
LookupRequest (word/text, context, lang, mode, requestId)
  │
  ├──► 0. Abort any previous in-flight request from same surface/tab
  ├──► 1. Custom Vocabulary / Glossary Lookup (< 5ms, Dexie)
  │         • Single word → emit LOOKUP_GLOSSARY_MATCH immediately if isGlossary
  │         • Sentence    → run Aho-Corasick GlossaryMatcher to collect spans
  ├──► 2. Cache Check (L1 memory LRU → L2 IndexedDB `lookup_cache`)
  │         • Key: hash(kind, mode, sourceLang, targetLang, normalizedQuery, activeProviderChainVersion)
  │         • TTL: 30 days (online dict), 7 days (cloud translation), bypass cache for offline/local-only
  ├──► 3. Mode Routing & Provider Failover Chain
  │         • Filter providers by supportsPair() & enabled & CircuitBreaker.canExecute(providerId)
  │         • Execute primary provider with hard per-provider timeout (offline: 1s, online: 5s, LLM: 20s)
  │         • On success: record success, emit LOOKUP_COMPLETE, write L1/L2 cache
  │         • Optional Enrichment: if EN→ZH served by offline ECDICT without audioUrl,
  │           fire non-blocking enrichment via dictionaryapi.dev and emit LOOKUP_PARTIAL update
  │         • On error (network/5xx/429/timeout): record failure in CircuitBreaker, try next provider
  │         • On NOT_FOUND across all dictionary providers: auto-fallback to Translation pipeline
  └──► 4. Return structured LookupResponse (with provider attribution, locality badge, timings)
```

#### Circuit Breaker (`src/core/circuit-breaker.ts`)

Per-provider state machine persisted in `chrome.storage.session`:
- **`CLOSED`:** Normal operation. Tracks failures in a 2-minute sliding window.
- **`OPEN`:** Tripped after **3 consecutive transient failures** (HTTP 429, 5xx, timeout, network error — NOT `404 Not Found`!). Rejects immediately (0ms failover to next provider) for a cooldown window (`30s → 60s → 180s` capped exponential backoff).
- **`HALF_OPEN`:** After cooldown elapses, allows 1 probe request. Success resets to `CLOSED`; failure re-opens with increased backoff.
- Offline providers (`ecdict-offline`, `cedict-offline`, `yomitan-offline`) are exempt from network circuit-breaking.

---

## 7. Provider Stack & Language-Pair Routing Matrix

### 7.1 Translation Provider Stack

#### Tier 1 (Default Free): Chrome / Edge Built-in `Translator` & `LanguageDetector`

Both Chrome (138+ desktop) and Edge (148+ desktop) expose standard global `Translator` and `LanguageDetector` APIs powered by on-device browser-managed models. Because these APIs exist only in **Window contexts** (not MV3 Service Workers) and require **user activation** to initiate a model download, Glossa implements a **Two-Path Window Execution Bridge**:

| `availability()` State | Execution Context | Behavior |
| :--- | :--- | :--- |
| `'available'` | **Path A (HTTPS Content Script / Popup / Dashboard Window)** or **Path B (Offscreen Document fallback for `http://` or Permissions-Policy-restricted pages)** | Immediately creates/reuses cached `Translator` session, checks `measureInputUsage(text) <= translator.inputQuota` (chunking long text by sentence if needed), translates via `translateStreaming()` with `AbortSignal`. Zero data leaves the device. |
| `'downloadable'` / `'downloading'` | **Invoking User-Activated Window** (Popup, Dashboard, or HTTPS Popover button click) | Never calls `create()` silently (avoids `NotAllowedError`). Orchestrator immediately falls back to Tier 2 (**MyMemory**) so the user gets an instant translation, while showing a subtle **"Download free on-device model"** action button. Clicking that button triggers `Translator.create({ ..., monitor })` with real user activation and streams `downloadprogress` (`0–100%`). Once downloaded, the browser shares the model across all contexts (`'available'`). |
| `'unavailable'` | N/A | Marked unavailable for current session; transparently routes to Tier 2 (**MyMemory**) or user's configured BYOK provider. |

- **Language code mapping:** Glossa `'zh-Hans'` → Built-in AI `'zh'`; `'en'` → `'en'`; `'ja'` → `'ja'`.

#### Tier 2 (Default Free Fallback): MyMemory

- Endpoint: `GET https://api.mymemory.translated.net/get?q={text}&langpair={src}|{tgt}` (optional user-provided email via `configSchema` raises free daily word allowance from 5,000 to 50,000 chars/day).
- Strips boilerplate quota-exceeded warning strings (`MYMEMORY WARNING`) into structured `RATE_LIMITED` errors that trip the circuit breaker cleanly.

### 7.2 Dictionary Provider Stack & Default Routing Matrix

| Language Pair | Mode | Primary Provider(s) | Enrichment / Secondary | Fallback Chain |
| :--- | :--- | :--- | :--- | :--- |
| **`EN → ZH`** | Bilingual | **ECDICT (Offline IndexedDB)** *(EN+ZH defs, IPA, Collins/Oxford/CET/IELTS/TOEFL/GRE, lemmas)* | **`dictionaryapi.dev`** *(async US/UK audio enrichment)* | `freedictionaryapi.com` → Translation fallback |
| **`EN → EN`** | Monolingual | **`dictionaryapi.dev`** *(IPA, audio, POS, definitions, examples)* | Offline ECDICT EN glosses *(instant offline fallback)* | `freedictionaryapi.com` → `en.wiktionary.org` |
| **`ZH → ZH`** | Monolingual | **Moedict** (`moedict.tw/c/{trad}.json` Cross-Strait → `moedict.tw/uni/{trad}` Revised, OpenCC S↔T normalized) | Offline CC-CEDICT Pinyin *(if Moedict lacks reading)* | `zh.wiktionary.org` |
| **`ZH → EN`** | Bilingual | **CC-CEDICT (Offline IndexedDB)** *(S+T headwords, tone Pinyin, EN glosses)* | — | `freedictionaryapi.com` (`zh`) → `en.wiktionary.org` → Translation fallback |
| **`JA → EN`** | Bilingual | **User Yomitan JA→EN Pack** *(if installed)* → **Jotoba** (`POST /api/search/words` — furigana, pitch accent, JLPT, audio, kanji) | — | **Jisho** (`/api/v1/search/words`) → `en.wiktionary.org` → Translation fallback |
| **`JA → ZH`** | Bilingual | **User Yomitan JA→ZH Pack** *(if installed)* → **Jotoba** *(Chinese glosses where available + pitch/furigana/kanji)* | `ja.wiktionary.org` / `zh.wiktionary.org` | Jotoba/Jisho JA→EN entry + translated glosses *(labeled)* → Translation fallback |
| **`JA → JA`** | Monolingual | **User Yomitan JA→JA Pack** *(if installed, e.g., 大辞林/明鏡)* → **`ja.wiktionary.org`** | Jotoba pitch accent & furigana enrichment | Translation fallback *(none needed if monolingual)* |
| **`EN → JA` / `ZH → JA`** | Bilingual | **User Yomitan Pack** *(if installed)* → **Jotoba** / `ja.wiktionary.org` | — | Translation fallback |

#### External Endpoint Notes & Hygiene
- **`dictionaryapi.dev`:** `GET https://api.dictionaryapi.dev/api/v2/entries/en/{word}` — pure JSON.
- **`freedictionaryapi.com`:** `GET https://freedictionaryapi.com/api/v1/entries/{lang}/{word}` — pure JSON.
- **Moedict:** `GET https://www.moedict.tw/c/{trad}.json` (Cross-Strait / 兩岸詞典) & `GET https://www.moedict.tw/uni/{trad}` (Mandarin Revised / 重編國語辭典); input simplified Chinese normalized via `opencc-js`, Moedict tilde/backtick cross-reference tokens stripped into clean plain text, output converted to `zh-Hans` when user's target is `zh-Hans`.
- **Jotoba:** `POST https://jotoba.de/api/search/words` with `{ query, language, no_english }`; relative `audio` URLs resolved strictly against `https://jotoba.de` allowlist; `pitch` array mapped directly into `PitchAccentPart[]`.
- **Wiktionary (`en/zh/ja.wiktionary.org`):** Uses Wikimedia REST API (`/api/rest_v1/page/definition/{word}`) with descriptive `Api-User-Agent` header; all HTML fragments in Wikimedia responses are stripped via a **strict DOM-free plain-text extractor** (never injected as HTML) before creating `Sense` objects.

---

## 8. Standardized Offline Dictionaries & Enrichment Packs

Glossa provides a **100% open-licensed, on-demand downloadable offline solution for all 9 EN / ZH / JA language pairs plus 3 shared lexical enrichment banks**, normalized into a **standardized per-language IndexedDB schema** so every dictionary renders consistently regardless of upstream source format.

### 8.1 Full 9-Dictionary Offline Catalog (Direct Upstream Download)

Users download any dictionary or enrichment directly from verified upstream open-data mirrors in **Settings → Offline Dictionaries** (with per-origin `chrome.permissions.request`, live streaming download/indexing progress, cancellation, and 1-click deletion):

| Pack ID | Pair | Upstream Dictionary | Size | Entries | Standardized Fields |
| :--- | :--- | :--- | :---: | :---: | :--- |
| **`en-zh`** | `EN → ZH` | **ECDICT Full** (`skywind3000/ECDICT`) | ~19 MB | ~770k | IPA, POS, Chinese glosses (S/T), inflection forms, Oxford/Collins/CET/IELTS/TOEFL/GRE/BNC badges |
| **`en-en`** | `EN → EN` | **Open English WordNet 2026** (`en-word.net`) | 9.4 MB | ~162k | IPA, POS, definitions, examples, synonyms, antonyms |
| **`en-ja`** | `EN → JA` | **EJDict + Kaikki Wiktionary** | 5.5 MB | ~70k | IPA, POS, Japanese glosses, examples |
| **`zh-en`** | `ZH → EN` | **CC-CEDICT** (MDBG) | 4.0 MB | ~124k | Simplified & Traditional headwords, tone Pinyin, English glosses |
| **`zh-zh`** | `ZH → ZH` | **Moedict 重編國語辭典** (MOE) | ~16 MB | ~161k | Simplified & Traditional headwords, tone Pinyin, Zhuyin, POS, definitions, examples, synonyms/antonyms |
| **`zh-ja`** | `ZH → JA` | **Kaikki Wiktionary (ZH→JA)** | 1.8 MB | ~50k | Simplified & Traditional headwords, enriched Pinyin, POS, Japanese glosses |
| **`ja-en`** | `JA → EN` | **JMdict Compact** (`yomidevs/jmdict-yomitan`) | 15.4 MB | ~210k | Kanji headword, Kana furigana, grammar rules, POS, English glosses, common badge |
| **`ja-zh`** | `JA → ZH` | **Kaikki Wiktionary (JA→ZH)** | 7.2 MB | ~120k | Kanji headword, Kana furigana, POS, Chinese glosses (S/T), examples |
| **`ja-ja`** | `JA → JA` | **Kaikki Wiktionary (JA→JA)** | 13.1 MB | ~100k | Kanji headword, Kana furigana, POS, Japanese definitions, examples |

### 8.2 Shared Lexical Enrichment Packs

Automatically cross-joined at query time across all installed dictionaries of the same source language:

- **`meta-ja-pitch` (Kanjium Pitch Accents, 1.1 MB):** Joins downstep positions to render inline SVG pitch accent graphs on `JA → EN`, `JA → ZH`, and `JA → JA`.
- **`meta-ja-kanji` (KANJIDIC2, 0.7 MB):** Joins per-character On’yomi, Kun’yomi, meanings, JLPT level, grade, and stroke counts into the Kanji Breakdown grid (and serves standalone single-Kanji lookups).
- **`meta-en-ipa` (Kaikki English IPA Bank, 2.7 MB):** Joins US & UK IPA transcriptions across `EN → EN`, `EN → JA`, and `EN → ZH`.

Tiny starter seeds for `en-zh` and `zh-en` remain bundled inside `public/packs/` for instant offline lookups on first install, and upgrade cleanly in-place when users download the full packs.

### 8.3 Optional User-Imported Dictionary Archives

Supports standard Yomitan / Yomichan `.zip` dictionary & enrichment archives imported via file picker in **Settings → Offline Dictionaries**:
1. Decompress `.zip` (`fflate.unzipSync`), validate `index.json`, and strip all raw HTML/untrusted tags.
2. Normalize once at import time directly into the exact same provider-agnostic tables (`dict_en` / `dict_zh` / `dict_ja`, `en_phonetics`, `ja_pitch_accents`, `ja_kanji`, `word_frequencies`) and register metadata in `dictionary_packs` (`origin: 'imported'`).
3. Users can toggle or remove imported packs independently without affecting any other pack.

---

## 9. Saved Vocabulary & Local Storage

### 9.1 `VocabularyItem` Model

Vocabulary stores strictly minimal word records (trimmed canonical headword + source language + `createdAt`). Dictionary meanings, phonetics, and examples are looked up lazily on demand in whichever target language the user chooses on the Vocabulary page. No soft deletion or tombstones are stored.

```typescript
// Wire / OneDrive JSON format (schemaVersion: 1)
export interface VocabularyWireItem {
  term: string;                      // trimmed canonical dictionary headword (e.g. "apple", "NASA", "不是")
  sourceLang: ConcreteLang;          // 'en' | 'zh-Hans' | 'ja'
  createdAt: number;                 // UTC epoch ms
}

// IndexedDB record (compound primary key [sourceLang+normalizedTerm])
export interface VocabularyItem extends VocabularyWireItem {
  normalizedTerm: string;            // lowercased EN / trimmed ZH & JA (IndexedDB PK only)
}
```

### 9.2 Dexie.js (`GlossaDB`) IndexedDB Schema

All dictionary and enrichment tables are **100% provider-agnostic**; upstream formats and user-imported archives are normalized once during download/import into these canonical tables:

```typescript
// Database: "GlossaDB", version 1 (provider-agnostic per-language tables + pack-scoped enrichments)
{
  vocabulary:       '[sourceLang+normalizedTerm], sourceLang, createdAt',
  dictionary_packs: 'packId, status, origin, category, [sourceLang+targetLang], priority',
  dict_en:          '++id, [packId+wordLower], packId, wordLower, lemma',
  dict_zh:          '++id, [packId+headword], packId, headword',
  dict_ja:          '++id, [packId+expression], [packId+reading], packId, expression, reading',
  en_phonetics:     '++id, [packId+wordLower], packId, wordLower',
  ja_pitch_accents: '++id, [packId+expression], packId, expression, reading',
  ja_kanji:         '++id, [packId+literal], packId, literal',
  word_frequencies: '++id, [packId+lang+term], [lang+term], packId',
  lookup_cache:     'cacheKey, expiresAt, providerId',
  sync_meta:        'key'
}
```

### 9.3 Export & Import Formats

- **JSON (Lossless):** Minimal `VocabularyWireItem[]` (`schemaVersion: 1`, `{ term, sourceLang, createdAt }`). Excludes all secrets.
- **CSV (Spreadsheet):** UTF-8 with BOM (`\uFEFF`), RFC-4180 escaped columns (`term, reading, source_lang, target_lang, definition, created_at`) with definitions resolved on demand in the chosen Target Language.
- **Anki Export:** Generates clean UTF-8 TSV with Anki header directives (`#separator:tab`, `#html:false`, `#tags column:5`) resolving definitions for the chosen Target Language.

---

## 10. Two-Channel Cross-Device Sync Architecture

Glossa separates sync into two clean, independent channels:

1. **Extension Settings → Edge / Chrome Account (`chrome.storage.sync`):**
   - Non-secret preferences (`targetLang`, `defaultMode`, `triggerMode`, `theme`, `tonePalette`, `disabledDomains`, `disabledProviders`, `routingOverrides`, non-secret `providerConfigs`, and non-secret `sync` preferences) persist in `chrome.storage.sync` (mirrored to `chrome.storage.local`) and propagate live via `chrome.storage.onChanged`.
   - OAuth tokens (`glossa_secrets`), offline dictionaries, and `lookup_cache` remain strictly local.
2. **Vocabulary Wordbook → OneDrive App Folder (`OneDriveSyncProvider`):**
   - Uses OAuth 2.0 Authorization Code + **PKCE (`S256`)** via `chrome.identity.launchWebAuthFlow` with least-privilege scope `Files.ReadWrite.AppFolder offline_access openid profile email`.
   - Stores active-only `VocabularyWireItem[]` (`schemaVersion: 1`, `{ term, sourceLang, createdAt }`) in `Apps/Glossa/glossa-vocabulary.json`.
   - Uses **Local Pending Ops (Delta Replay)** (`pendingAdds` / `pendingDeletes` in local `sync_meta`): true hard deletes everywhere, `If-None-Match` (`304`) conditional pulls, `If-Match` (`412`) optimistic conflict replay, and automatic refresh-token rotation + silent `prompt=none` renewal.

### 10.2 Deterministic Merge Engine (`src/sync/merge-engine.ts`)

Every sync cycle executes **Pull → Merge → Local Commit → Push (if local changed)**:

1. **Identity & Natural-Key Reconciliation:**
   - Primary match by `item.id`.
   - Secondary match by `(normalizedTerm, sourceLang)` if two offline devices independently created the same word before their first sync: keeps the earlier `createdAt`'s `id`, marks the duplicate `id` as a tombstone, and merges fields cleanly so neither note nor tag is lost.
2. **Tombstones (`deletedAt`):**
   - Deletion sets `deletedAt = nowUtcMs` and `updatedAt = nowUtcMs` (never hard-deletes immediately).
   - If an item is deleted on Device A (`deletedAt = t2`) while edited earlier on Device B (`updatedAt = t1 < t2`), the tombstone wins. If recreated/edited later (`updatedAt = t3 > t2` with `deletedAt = null`), resurrection wins cleanly.
   - Tombstones older than **90 days** are garbage-collected during periodic compaction.
3. **Scalar Fields (UTC `updatedAt` LWW):**
   - Compare `local.updatedAt` vs `remote.updatedAt` (deterministic tie-breaker: lexicographically higher `deviceId`).
   - Winning side supplies `term`, `reading`, `customDefinition`, `notes`, `isGlossary`, `isSaved`, `contextSentence`, `savedSenses`.
4. **Tags (`tags: string[]`) — Set-Union Merge:**
   - On concurrent modification (both local and remote updated since `lastSyncedAt`), compute set-union `sortedUnique([...local.tags, ...remote.tags])` so tags added on different devices are never dropped.
   - When only one side changed since `lastSyncedAt`, honor that side's exact tag list (so intentional tag removal syncs reliably!).
5. **SRS State Protection:**
   - When merging `srs`, prefer the record with the newer `lastReview` timestamp (or higher `reps` if equal), preventing a passive note edit on one device from rolling back a completed flashcard review from another device.

### 10.3 Sync Tiers

#### Tier 1 (Default Zero-Config): Sharded + Compressed `chrome.storage.sync`
- **Hard Browser Limits:** `102,400 B` total quota, `8,192 B` per key, `512` max keys, `120 writes/min`.
- **Encoding Pipeline:**
  1. Compact serialization (strip redundant empty defaults, omit bulky `savedSenses` examples beyond top 2 if nearing quota).
  2. `fflate.deflateSync(utf8Bytes, { level: 9 })` → Base64 string.
  3. Slice into deterministic shards of **`≤ 7,400 bytes`** per key (`glossa_s_00`, `glossa_s_01`, …), leaving comfortable overhead below 8,192 B for key names and JSON escaping.
  4. Write manifest key `glossa_s_meta` (`{ v: 1, shards: N, sha256, updatedAt, deviceId }`) + only modified shards; remove stale trailing shards.
- **Estimated Capacity:** ~1,500–3,000 vocabulary items depending on context sentence length.
- **Write Hygiene:** Debounced minimum **15s** flush interval; Dashboard displays live quota bar and proactively prompts upgrade to Tier 2 at **80% capacity**.
- **Scope:** Syncs natively across Chrome↔Chrome (Google Profile) or Edge↔Edge (Microsoft Profile).

#### Tier 2 (Cross-Browser Chrome ↔ Edge, Unlimited)
- **GitHub Gist Provider (`gist-provider.ts`):**
  - Uses a private Gist with a user-supplied fine-grained PAT (`gist` scope only, stored local-only).
  - Stores gzipped Base64 (`glossa-sync-v1.json.gz.b64`) or plain JSON (`glossa-sync-v1.json`, configurable for human inspection).
  - Uses `If-None-Match` (`ETag`) on `GET` to avoid wasting GitHub API rate limits and checks `updated_at` / ETag conflict before `PATCH` (automatic pull → re-merge → retry up to 3 times on conflict).
- **WebDAV Provider (`webdav-provider.ts`):**
  - Works with Nextcloud, OwnCloud, Jianguoyun (坚果云), Koofr, and self-hosted WebDAV servers.
  - Reads/writes `/glossa/sync-v1.json.gz` using `GET` + `If-None-Match` and `PUT` + `If-Match` optimistic locking.
  - Requests dynamic optional host permission for the configured WebDAV origin via `chrome.permissions.request()`.

---

## 11. Hover Popover UX & Shadow DOM Isolation

### 11.1 Shadow DOM Popover Isolation & Styling Hardening

Mounted via WXT's `createShadowRootUi(ctx, { name: 'glossa-popover', position: 'overlay', isolateEvents: ['keydown', 'keyup', 'keypress', 'mousedown', 'click'] })`:

1. **Zero Host-Page CSS Leakage (Both Directions):**
   - Host wrapper uses `all: initial; position: fixed; z-index: 2147483647; pointer-events: none;` (popover card sets `pointer-events: auto`).
   - **Tailwind `rem → px` Transform:** Inside Shadow DOM, `rem` units still resolve against the *host page's* `<html>` `font-size`. Glossa's content-script CSS build pipeline runs a PostCSS transform converting all `rem` values (including `@media` breakpoints) to explicit `px` (`1rem = 16px`).
   - **Tailwind `@property` Collision Prevention:** Namespaces Tailwind v4 `--tw-*` custom properties and `@property` declarations to `--glossa-tw-*` inside `shadow-popover.css` so zero rules collide with Tailwind v3 host pages.
2. **Smart Viewport Positioning:**
   - Anchors to `selection.getRangeAt(0).getBoundingClientRect()`, prefers below selection, flips above when needed, clamps within viewport bounds, and supports dragging.
3. **Theme Respect:** Supports `system` (`prefers-color-scheme`), `light`, and `dark` themes independently of host page styles.

### 11.2 Popover Visual Anatomy

```text
┌───────────────────────────────────────────────────────────────────┐
│ G  [日本語 ▾ ⇄ 简体中文 ▾ ↺]   [Dict | Trans]    [★] [📖] [⚙] [✕] │
├───────────────────────────────────────────────────────────────────┤
│  食べる  [たべる]                                                 │
│    ↳ inflected from 食べさせられた (causative · passive · past)   │
│  [🔊 Listen] [0.7×]  た ‾べ‾る (2 · Nakadaka SVG)  [JLPT N5]      │
│                                                                   │
│  v1 · 他动词                                                      │
│   1. 吃，进食                                                      │
│      「毎日朝ごはんを食べます。」                                  │
│      每天吃早饭。                                                  │
│   2. 维持生计，谋生                                                │
│                                                                   │
├───────────────────────────────────────────────────────────────────┤
│                                                            [Copy] │
└───────────────────────────────────────────────────────────────────┘
```

### 11.3 Language-Specific Renderers

- **English:** US/UK IPA labels, cached audio URL playback (falling back to Web Speech / `chrome.tts`), **0.7x slow TTS** button, proficiency/frequency badges (`Oxford 3000`, `Collins ★★★★`, `CET4`, `CET6`, `IELTS`, `TOEFL`, `GRE`).
- **Chinese:** **Tone-colored Pinyin** rendered via `<span data-tone="1..5">` with customizable palettes, optional Bopomofo, normal/0.7x TTS.
- **Japanese:** Semantic `<ruby>` Furigana + **deterministic inline SVG Pitch Accent Graph** rendered from `PitchAccentPart[]`, JLPT & Common badges, audio/TTS.

### 11.4 Interactions

- Popover trigger modes (configured in Settings): floating Glossa icon on selection, instant open on selection, or manual via right-click context menu.
- All popover actions (language switch/swap, `Dict`/`Trans` toggle, Save/Unsave star, Audio/0.7× slow playback, Copy, Vocabulary, Settings, Close) are mouse/pointer-driven with zero global or in-popover keyboard shortcut bindings.

---

## 12. Security, Privacy & Manifest Permissions

### 12.1 Zero Raw HTML Injection

- Every external dictionary and translation provider adapter parses upstream JSON/text into strictly typed plain strings (`string`) or structured token arrays (`FuriganaSegment[]`, `PinyinSyllable[]`, `PitchAccentPart[]`).
- No upstream HTML string is ever stored in `DictionaryEntry` or rendered via `dangerouslySetInnerHTML` or `innerHTML`.
- All UI components render strictly through Preact JSX text interpolation (`{gloss}`).
- Audio URLs undergo strict validation (`new URL(url).protocol === 'https:'` and trusted domain checks). If a host page's Content Security Policy (`media-src`) blocks direct `<audio>` playback inside the content script, playback is routed to the Background/Offscreen Document automatically.

### 12.2 Local-Only Secrets Isolation

- All credentials (Azure key, DeepL key, OpenAI/LLM API key, GitHub Gist PAT, WebDAV password) are persisted solely in `chrome.storage.local` under a dedicated `glossa_secrets` key.
- `SyncPayload` and JSON exports explicitly exclude `glossa_secrets` by construction (type-level separation between `UserSettings` and `ProviderSecrets`).
- Content scripts never receive secret values — all authenticated cloud calls execute exclusively inside the Background Service Worker.

### 12.3 Minimal MV3 Permissions & CSP

```jsonc
{
  "manifest_version": 3,
  "permissions": [
    "storage",      // chrome.storage.local, .session, .sync
    "alarms",       // periodic background sync & cache GC
    "offscreen",    // Built-in AI Window fallback on HTTP/restricted pages + audio proxy
    "tts",          // reliable normal/0.7x speech synthesis fallback
    "contextMenus"  // right-click "Look up in Glossa" fallback on pages blocking mouseup
  ],
  "host_permissions": [
    "https://api.dictionaryapi.dev/*",
    "https://freedictionaryapi.com/*",
    "https://www.moedict.tw/*",
    "https://jotoba.de/*",
    "https://jisho.org/*",
    "https://*.wiktionary.org/*",
    "https://api.mymemory.translated.net/*"
  ],
  "optional_host_permissions": [
    "https://*/*",
    "http://localhost/*",
    "http://127.0.0.1/*"
  ],
  "content_scripts": [
    { "matches": ["http://*/*", "https://*/*"], "js": ["content-scripts/content.js"] }
  ],
  "content_security_policy": {
    "extension_pages": "script-src 'self'; object-src 'self';"
  }
}
```

- Background network calls are restricted to the explicit free dictionary/translation API origins above; BYOK cloud endpoints (Azure, DeepL, OpenAI, localhost Ollama), Tier 2 Sync origins (GitHub Gist, WebDAV), and on-demand full-pack downloads request targeted optional host permissions at configuration/download time via `chrome.permissions.request({ origins: [origin] })`.
- Offline packs (`public/packs/*.gz`) are fetched internally via `chrome.runtime.getURL()` inside the Background Service Worker and are never bundled into the content script.
- Every popover response displays a subtle locality pill (`Offline`, `On-Device AI`, or `Cloud · <Provider>`) so users always know whether text left their machine.

---

## 13. Performance Budgets & Testing Strategy

### 13.1 Latency & Bundle Budgets

| Metric | Target Budget |
| :--- | :--- |
| Content script JS + CSS bundle | `< 80 KB` gzipped (Preact + Popover UI + lightweight selection classifier) |
| Shadow DOM Popover first mount | `< 30 ms` |
| Custom Glossary lookup | `< 5 ms` |
| Offline Dictionary lookup (ECDICT / CC-CEDICT / Yomitan) | `< 20 ms` p95 |
| Built-in AI translation (`available`, short sentence) | `< 150 ms` to first token |
| Online dictionary / translation | `< 600 ms` p95 (skeleton UI at 100ms, 5s timeout + automatic failover) |
| CSS Custom Highlight scan slice | `≤ 8 ms` per idle frame (non-janking) |

### 13.2 Testing Pyramid

1. **Unit Tests (Vitest):**
   - `Intl.Segmenter` single-word vs multi-word classification across EN, ZH (Simplified & Traditional), and JA (including inflected predicates and edge punctuation).
   - Kanji-only `zh` vs `ja` disambiguation matrix (kana context, Shinjitai vs Simplified, `<html lang>` mismatches, `LanguageDetector` mock outputs).
   - EN lemmatizer, JA recursive deinflector (multi-step conjugation chains), OpenCC S↔T + Pinyin tone parser.
   - Safe Wiktionary/Moedict/Yomitan parsers (explicit XSS/HTML-injection fuzz fixtures verifying zero tags survive).
   - Circuit breaker state transitions (`CLOSED → OPEN → HALF_OPEN`).
   - Deterministic Sync Merge Engine (tombstone precedence, resurrection, UTC LWW tie-breaking, concurrent tag set-union vs single-side removal, SRS regression guard) + `chrome.storage.sync` shard compression/boundary tests (`< 8,192 B` invariant).
2. **Integration Tests (Vitest + `fake-indexeddb`):**
   - `LookupOrchestrator` failover chains, `AbortController` superseding cancellation, L1/L2 cache TTL & invalidation, async audio enrichment merging.
   - Dexie pack hydration & resumability, Yomitan `.zip` fixture import & query priority.
3. **End-to-End Tests (Playwright + Chromium Extension):**
   - Real extension loaded in Chromium against fixture pages:
     - Standard article page (single-word dict, sentence translate, 1-click mode toggle, monolingual tab).
     - Hostile CSS stress page (`html { font-size: 10px }`, Tailwind v3 `--tw-*` gradient rules, aggressive `* { box-sizing }` reset) verifying Shadow DOM layout & host page integrity.
     - CSS Custom Highlight API saved-word underlining without DOM mutation.
     - Popup quick lookup + Dashboard Wordbook CRUD, Glossary override pinning, Export (JSON/CSV/Anki).

---

## 14. Phased Implementation Roadmap

| Milestone | Scope & Deliverables | Exit Criteria |
| :--- | :--- | :--- |
| **M0: Project Scaffold & Foundation** | Initialize WXT + Preact + TypeScript + Tailwind CSS (Shadow DOM hardened); setup Vitest, Playwright, ESLint; implement typed RPC/Port messaging, Settings & local-only Secrets store, Dexie `GlossaDB` skeleton. | Extension loads cleanly in Chrome & Edge; Shadow DOM popover renders identically on CSS stress fixture; CI unit tests green. |
| **M1: Selection Pipeline & Offline Core Dictionaries** | Implement `Intl.Segmenter` classifier, Kanji `zh`/`ja` disambiguator, EN/JA deinflectors, OpenCC S↔T & Pinyin parser; build ETL script (`scripts/build-dict-packs.ts`) for `ecdict-core` & `cedict-full`; implement `ProviderRegistry`, `LookupOrchestrator`, Circuit Breaker, L1/L2 cache, and offline ECDICT + CC-CEDICT providers. | Selecting EN or ZH words offline returns sub-20ms rich dictionary entries with IPA/tone-colored Pinyin, badges, and lemma info. |
| **M2: Online Dictionaries, Translation & Built-in AI Bridge** | Implement Chrome/Edge Built-in `Translator` & `LanguageDetector` two-path Window bridge (incl. Offscreen fallback & user-gesture download UX), MyMemory, `dictionaryapi.dev` (+ EN audio enrichment), `freedictionaryapi.com`, Moedict (Cross-Strait + Revised), Jotoba (with SVG pitch accent + Furigana), Jisho, Wiktionary safe parser, plus BYOK providers (Azure, DeepL, OpenAI-compatible). | Full EN/ZH/JA bilingual + monolingual + translation routing works end-to-end with seamless failover and streaming cancellation. |
| **M3: Vocabulary, Custom Glossary, Highlighting & Dashboard** | Implement unified `VocabularyItem` CRUD, Glossary pinning + Aho-Corasick sentence highlighting, CSS Custom Highlight API page underlines, Toolbar Popup, and Full-Page Dashboard (Wordbook, Glossary editor, declarative `configSchema` Provider Settings, JSON/CSV/Anki export/import). | Users can save words with context, pin glossary overrides, highlight saved words non-destructively, and configure providers from Dashboard. |
| **M4: Cross-Device Sync, Yomitan Packs & FSRS Review** | Implement deterministic Merge Engine, Tier 1 sharded `chrome.storage.sync`, Tier 2 GitHub Gist & WebDAV sync providers, on-demand `ecdict-full` pack downloader, Yomitan `.zip` pack importer, and Dashboard FSRS flashcard review view. | Multi-profile sync converges deterministically across Chrome & Edge; Yomitan JA packs import and rank cleanly; FSRS reviews schedule accurately. |
| **M5: Polish, Accessibility & Store Readiness** | Full keyboard navigation & ARIA roles in Shadow DOM popover, slow/normal audio polish, domain blocklist, onboarding wizard (target language + Built-in AI model pre-download), full Playwright E2E suite, Chrome Web Store & Edge Add-ons packaging. | All performance budgets met; zero raw-HTML/secret audit findings; store release artifacts build cleanly. |
