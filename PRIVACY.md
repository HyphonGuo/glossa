# Privacy Policy for Glossa

**Effective Date:** December 18, 2026

Glossa is an offline-first translator, dictionary, and vocabulary browser extension for English, Simplified Chinese, and Japanese. Glossa is built with a **local-first, zero-backend** architecture: we do not operate Glossa servers, collect analytics or telemetry, display advertisements, or sell user data.

---

## 1. Data Stored Locally on Your Device

All core extension data is stored strictly inside your browser's extension storage (`IndexedDB` and `chrome.storage.local`):

- **Saved Vocabulary:** Words you choose to save (term, source language, and timestamp). Glossa does **not** store browsing URLs, page titles, or surrounding webpage context sentences in your vocabulary.
- **Offline Dictionaries & Lookup Cache:** Bundled starter packs, optional open-source offline dictionary packs you download, custom Yomitan archives you import, and temporary lookup cache entries.
- **Settings & Preferences:** Target language, theme, trigger mode, disabled domains, and provider routing preferences.

Glossa never reads or writes to host websites' `localStorage` or `IndexedDB`, and skips password input fields.

---

## 2. When Network Requests Occur

Glossa only sends network requests in the following user-initiated situations:

1. **Online Dictionary & Translation Fallbacks:** If a selected word or phrase cannot be answered locally (by installed offline dictionaries or your browser's on-device Built-in AI Translator) and you have online fallback providers enabled in **Settings → Providers**, Glossa sends **only the selected text** (and language pair) directly from your browser to the enabled third-party provider:
   - DictionaryAPI (`api.dictionaryapi.dev`)
   - FreeDictionaryAPI (`freedictionaryapi.com`)
   - Moedict (`www.moedict.tw`)
   - Jotoba (`jotoba.de`)
   - Jisho (`jisho.org`)
   - Wiktionary (`*.wiktionary.org`)
   - MyMemory (`api.mymemory.translated.net`)
   
   You can disable any or all online providers at any time in **Settings → Providers** to operate 100% offline.

2. **Optional Offline Dictionary Pack Downloads:** When you click **Download** in **Settings → Offline Dictionaries**, Glossa requests optional host permission for the upstream source and downloads the open-licensed dictionary archive directly from its upstream host into your browser's local IndexedDB.

3. **Optional Microsoft OneDrive Vocabulary Sync:** If you explicitly opt into OneDrive Sync in **Settings → Sync**, Glossa authenticates using Microsoft OAuth 2.0 PKCE (`chrome.identity`) with the least-privilege `Files.ReadWrite.AppFolder` scope. Glossa can only read and write its own `glossa-vocabulary.json` file inside OneDrive's isolated AppFolder — it cannot access any other files in your OneDrive. OAuth tokens are stored exclusively in `chrome.storage.local` on your device and are never transmitted to any third party other than Microsoft's identity and Graph endpoints (`login.microsoftonline.com`, `graph.microsoft.com`).

4. **Optional Browser Account Settings Sync:** Non-secret extension settings (such as theme, target language, and routing preferences) can optionally sync through your browser profile's built-in `chrome.storage.sync`. This toggle can be disabled anytime in **Settings → Sync**. OAuth tokens and secrets are never placed in `chrome.storage.sync`.

---

## 3. Data Collection, Tracking & Third Parties

- **No Glossa backend servers:** We never receive, store, or inspect your lookups, vocabulary, browsing history, or Microsoft account details.
- **No analytics, ads, or remote code:** Glossa contains no third-party tracking scripts, crash reporters, advertising SDKs, or remotely loaded executable code.
- **No sale or transfer of user data:** Because we do not collect user data, we never sell, rent, or transfer it to third parties.

---

## 4. Your Control & Data Deletion

- **Delete vocabulary or offline packs:** Remove individual words in the Vocabulary page or delete offline packs in **Settings → Offline Dictionaries**.
- **Disconnect OneDrive:** Click **Sign out** in **Settings → Sync** to revoke local tokens; you may also delete `glossa-vocabulary.json` from your OneDrive AppFolder and revoke app access in your Microsoft account privacy dashboard.
- **Complete removal:** Uninstalling the Glossa extension removes all local IndexedDB and `chrome.storage.local` data from your browser.

---

## 5. Contact

If you have questions about this Privacy Policy, please open an issue on the Glossa repository at <https://github.com/HyphonGuo/glossa/issues>.
