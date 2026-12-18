import { strFromU8, unzipSync } from 'fflate';
import type { BaseLang, ProficiencyBadge } from '../core/models';
import { parseEcdictExchange } from '../linguistics/deinflect-en';
import { toSimplifiedChinese } from '../linguistics/zh-normalizer';
import { stripHtmlToPlainText } from '../providers/sanitize';
import type {
  EnDictRecord,
  EnPhoneticRecord,
  JaDictRecord,
  JaKanjiRecord,
  JaPitchAccentRecord,
  StandardizedSense,
  WordFrequencyRecord,
  ZhDictRecord,
} from './db';

/** Ingestion-only DTO for bundled ECDICT starter JSONL files. */
export interface RawEcdictStarterRow {
  wordLower: string;
  headword: string;
  phonetic?: string;
  definition?: string;
  translation?: string;
  pos?: string;
  collins?: number;
  oxford?: number;
  tag?: string;
  bnc?: number;
  frq?: number;
  exchange?: string;
  lemma?: string;
}

/** Ingestion-only DTO for bundled CC-CEDICT starter JSONL files. */
export interface RawCedictStarterRow {
  id?: number;
  simplified: string;
  traditional: string;
  pinyin: string;
  glosses: string[];
}

const ECDICT_TAG_BADGES: Record<string, { scale: ProficiencyBadge['scale']; label: string }> = {
  zk: { scale: 'zhongkao', label: '中考' },
  gk: { scale: 'gaokao', label: '高考' },
  cet4: { scale: 'cet4', label: 'CET-4' },
  cet6: { scale: 'cet6', label: 'CET-6' },
  ielts: { scale: 'ielts', label: 'IELTS' },
  toefl: { scale: 'toefl', label: 'TOEFL' },
  gre: { scale: 'gre', label: 'GRE' },
};

const POS_NORM: Record<string, string> = {
  n: 'noun',
  'n.': 'noun',
  noun: 'noun',
  v: 'verb',
  'v.': 'verb',
  vt: 'verb',
  'vt.': 'verb',
  vi: 'verb',
  'vi.': 'verb',
  verb: 'verb',
  a: 'adj',
  'a.': 'adj',
  adj: 'adj',
  'adj.': 'adj',
  s: 'adj',
  r: 'adv',
  adv: 'adv',
  'adv.': 'adv',
  ad: 'adv',
  prep: 'prep',
  'prep.': 'prep',
  conj: 'conj',
  'conj.': 'conj',
  pron: 'pron',
  'pron.': 'pron',
  int: 'interj',
  'int.': 'interj',
  intj: 'interj',
  num: 'num',
  'num.': 'num',
  art: 'art',
  'art.': 'art',
};

export function normalizePos(raw?: string): string {
  const clean = stripHtmlToPlainText(raw ?? '').trim();
  if (!clean) return 'entry';
  const lower = clean.toLowerCase();
  return POS_NORM[lower] ?? clean;
}

/**
 * Safely extracts strictly plain text from a Yomitan glossary item
 * (supports string, text node, structured-content JSON tree, or legacy array).
 * Skips backlink anchors, scripts, styles, images, and furigana <rt>.
 */
export function extractYomitanGlossText(node: unknown, depth = 0): string {
  if (depth > 16 || node == null) return '';
  if (typeof node === 'string') return stripHtmlToPlainText(node);
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);

  if (Array.isArray(node)) {
    return node
      .map((child) => extractYomitanGlossText(child, depth + 1))
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (obj.type === 'text' && typeof obj.text === 'string') {
      return stripHtmlToPlainText(obj.text);
    }
    if (obj.type === 'structured-content') {
      return extractYomitanGlossText(obj.content, depth + 1);
    }
    const data = obj.data as Record<string, unknown> | undefined;
    if (
      data?.content === 'backlink' ||
      data?.content === 'attribution' ||
      data?.content === 'details-entry-examples' ||
      data?.content === 'extra-info' ||
      data?.content === 'example-sentence' ||
      data?.content === 'examples' ||
      data?.content === 'summary-entry'
    ) {
      return '';
    }
    const tag = typeof obj.tag === 'string' ? obj.tag.toLowerCase() : '';
    if (tag === 'script' || tag === 'style' || tag === 'img' || tag === 'iframe' || tag === 'rt' || tag === 'rp') {
      return '';
    }
    if ('content' in obj) {
      return extractYomitanGlossText(obj.content, depth + 1);
    }
    if (typeof obj.text === 'string') {
      return stripHtmlToPlainText(obj.text);
    }
  }

  return '';
}

/**
 * Extracts glosses and structured bilingual example sentences from Kaikki/JMdict
 * structured-content Yomitan definitions (keeping nested examples out of gloss text).
 */
export function extractYomitanGlossesAndExamples(rawList: unknown[]): {
  glosses: string[];
  examples: Array<{ source: string; translation?: string }>;
} {
  const glosses: string[] = [];
  const examples: Array<{ source: string; translation?: string }> = [];

  const extractRawPlainText = (node: unknown, depth = 0): string => {
    if (depth > 16 || node == null) return '';
    if (typeof node === 'string') return stripHtmlToPlainText(node);
    if (typeof node === 'number' || typeof node === 'boolean') return String(node);
    if (Array.isArray(node)) {
      return node.map((c) => extractRawPlainText(c, depth + 1)).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    }
    if (typeof node === 'object') {
      const o = node as Record<string, unknown>;
      const tag = typeof o.tag === 'string' ? o.tag.toLowerCase() : '';
      if (tag === 'script' || tag === 'style' || tag === 'img' || tag === 'iframe' || tag === 'rt' || tag === 'rp') {
        return '';
      }
      if ('content' in o) return extractRawPlainText(o.content, depth + 1);
      if (typeof o.text === 'string') return stripHtmlToPlainText(o.text);
    }
    return '';
  };

  const extractExampleNodes = (node: unknown, depth = 0) => {
    if (depth > 16 || node == null || examples.length >= 3) return;
    if (Array.isArray(node)) {
      for (const child of node) extractExampleNodes(child, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    const data = obj.data as Record<string, unknown> | undefined;

    if (data?.content === 'example-sentence') {
      const children = Array.isArray(obj.content) ? obj.content : [obj.content];
      let source = '';
      let translation = '';
      for (const child of children) {
        if (child && typeof child === 'object') {
          const cObj = child as Record<string, unknown>;
          const cData = cObj.data as Record<string, unknown> | undefined;
          if (cData?.content === 'example-sentence-a') {
            source = extractRawPlainText(cObj.content, depth + 1);
            continue;
          }
          if (cData?.content === 'example-sentence-b') {
            translation = extractRawPlainText(cObj.content, depth + 1);
            continue;
          }
        }
      }
      if (!source) source = extractRawPlainText(obj.content, depth + 1);
      if (source && examples.length < 3) {
        examples.push({ source, translation: translation || undefined });
      }
      return;
    }

    if (data?.content === 'examples') {
      const text = extractRawPlainText(obj.content, depth + 1);
      if (text && examples.length < 3) examples.push({ source: text });
      return;
    }

    if ('content' in obj) {
      extractExampleNodes(obj.content, depth + 1);
    }
  };

  const walk = (node: unknown, depth = 0) => {
    if (depth > 16 || node == null) return;
    if (typeof node === 'string') {
      const clean = stripHtmlToPlainText(node);
      if (clean) glosses.push(clean);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      if (obj.type === 'structured-content') {
        walk(obj.content, depth + 1);
        return;
      }
      const data = obj.data as Record<string, unknown> | undefined;
      if (data?.content === 'backlink' || data?.content === 'attribution' || data?.content === 'summary-entry') {
        return;
      }
      if (
        data?.content === 'details-entry-examples' ||
        data?.content === 'extra-info' ||
        data?.content === 'examples' ||
        data?.content === 'example-sentence'
      ) {
        extractExampleNodes(obj, depth + 1);
        return;
      }
      if (data?.content === 'glosses' && Array.isArray(obj.content)) {
        for (const li of obj.content) {
          extractExampleNodes(li, depth + 1);
          const text = extractYomitanGlossText(li, depth + 1);
          if (text) glosses.push(text);
        }
        return;
      }
      extractExampleNodes(obj, depth + 1);
      const text = extractYomitanGlossText(obj, depth + 1);
      if (text) glosses.push(text);
    }
  };

  for (const item of rawList) {
    if (typeof item === 'string') {
      const clean = stripHtmlToPlainText(item);
      if (clean) glosses.push(clean);
    } else {
      walk(item, 0);
    }
  }

  return {
    glosses: Array.from(new Set(glosses)).slice(0, 8),
    examples: examples.slice(0, 3),
  };
}

// =============================================================================
// 1. ECDICT CSV / Starter Record -> Standardized EnDictRecord (EN -> ZH)
// =============================================================================

export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function parseEcdictSenses(rawText?: string): StandardizedSense[] {
  if (!rawText) return [];
  const lines = rawText
    .replace(/\\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const grouped = new Map<string, string[]>();
  for (const line of lines) {
    const posMatch = line.match(/^([a-zA-Z]{1,6}\.)\s*(.+)$/);
    const pos = normalizePos(posMatch ? posMatch[1] : 'entry');
    const gloss = stripHtmlToPlainText(posMatch ? posMatch[2]!.trim() : line);
    if (!gloss) continue;
    const list = grouped.get(pos) ?? [];
    list.push(gloss);
    grouped.set(pos, list);
  }

  return Array.from(grouped.entries()).map(([pos, glosses]) => ({ pos, glosses }));
}

export function ecdictRecordToStandardized(
  rec: RawEcdictStarterRow,
  packId = 'en-zh',
): EnDictRecord | null {
  const headword = rec.headword.trim();
  if (!headword) return null;
  const senses = parseEcdictSenses(rec.translation || rec.definition);
  const exch = parseEcdictExchange(rec.exchange);
  const lemma = (rec.lemma || exch.lemma)?.trim();

  // Keep pure inflection pointer rows if they point to a lemma, even if gloss is minimal
  if (senses.length === 0 && !lemma) return null;

  const badges: ProficiencyBadge[] = [];
  if (rec.oxford === 1) badges.push({ scale: 'oxford', label: 'Oxford 3000' });
  if (rec.collins && rec.collins > 0) {
    badges.push({
      scale: 'collins',
      label: `Collins ${'★'.repeat(Math.min(5, rec.collins))}`,
      rank: rec.collins,
    });
  }
  if (rec.tag) {
    for (const token of rec.tag.toLowerCase().split(/\s+/)) {
      const mapped = ECDICT_TAG_BADGES[token];
      if (mapped) badges.push({ scale: mapped.scale, label: mapped.label });
    }
  }
  if (rec.bnc && rec.bnc > 0 && rec.bnc <= 10000) {
    badges.push({ scale: 'freq', label: `BNC #${rec.bnc}`, rank: rec.bnc });
  }

  const ipa = rec.phonetic?.trim()
    ? [{ text: `/${rec.phonetic.trim().replace(/^\/|\/$/g, '')}/` }]
    : undefined;

  const inflectionForms =
    exch.forms.length > 0
      ? exch.forms.slice(0, 6).map((f) => ({ label: f.label, form: f.form }))
      : undefined;

  return {
    packId,
    targetLang: 'zh',
    wordLower: headword.toLowerCase(),
    headword,
    ipa,
    lemma: lemma && lemma.toLowerCase() !== headword.toLowerCase() ? lemma : undefined,
    inflectionTags: exch.tags.length > 0 ? exch.tags : undefined,
    inflectionForms,
    badges: badges.length > 0 ? badges : undefined,
    senses,
  };
}

export function parseEcdictCsvRow(line: string, packId = 'en-zh'): EnDictRecord | null {
  if (!line.trim()) return null;
  const cols = parseCsvLine(line);
  const headword = (cols[0] ?? '').trim();
  if (!headword || headword.toLowerCase() === 'word') return null;

  return ecdictRecordToStandardized(
    {
      wordLower: headword.toLowerCase(),
      headword,
      phonetic: (cols[1] ?? '').trim() || undefined,
      definition: (cols[2] ?? '').trim() || undefined,
      translation: (cols[3] ?? '').trim() || undefined,
      pos: (cols[4] ?? '').trim() || undefined,
      collins: Number(cols[5] ?? 0) || undefined,
      oxford: Number(cols[6] ?? 0) || undefined,
      tag: (cols[7] ?? '').trim() || undefined,
      bnc: Number(cols[8] ?? 0) || undefined,
      frq: Number(cols[9] ?? 0) || undefined,
      exchange: (cols[10] ?? '').trim() || undefined,
    },
    packId,
  );
}

// =============================================================================
// 2. Open English WordNet 2026 JSON Zip -> Standardized EnDictRecord[] (EN -> EN)
// =============================================================================

interface OewnSynset {
  definition?: string[];
  example?: Array<string | { text?: string }>;
  members?: string[];
  partOfSpeech?: string;
}

interface OewnEntryPos {
  pronunciation?: Array<{ value?: string; variety?: string }>;
  sense?: Array<{ id?: string; synset?: string; antonym?: string[] }>;
}

export function parseOewnZip(zipBytes: Uint8Array, packId = 'en-en'): EnDictRecord[] {
  const files = unzipSync(zipBytes);
  const synsets = new Map<string, OewnSynset>();
  const entryFiles: string[] = [];

  for (const fname of Object.keys(files)) {
    const base = fname.split('/').pop() ?? fname;
    if (!base.endsWith('.json') || base === 'frames.json' || base === 'index.json') continue;
    if (base.startsWith('entries-')) {
      entryFiles.push(fname);
    } else if (/^(noun|verb|adj|adv|name)\./.test(base)) {
      const parsed = JSON.parse(strFromU8(files[fname]!)) as Record<string, OewnSynset>;
      for (const [synId, syn] of Object.entries(parsed)) {
        synsets.set(synId, syn);
      }
    }
  }

  // Map senseId -> lemma for antonym resolution
  const senseIdToWord = new Map<string, string>();
  const rawEntryMaps: Array<Record<string, Record<string, OewnEntryPos>>> = [];
  for (const fname of entryFiles) {
    const parsed = JSON.parse(strFromU8(files[fname]!)) as Record<
      string,
      Record<string, OewnEntryPos>
    >;
    rawEntryMaps.push(parsed);
    for (const [word, posMap] of Object.entries(parsed)) {
      for (const posObj of Object.values(posMap)) {
        for (const s of posObj.sense ?? []) {
          if (s.id) senseIdToWord.set(s.id, word);
        }
      }
    }
  }

  const byWord = new Map<string, EnDictRecord>();

  for (const parsed of rawEntryMaps) {
    for (const [word, posMap] of Object.entries(parsed)) {
      const cleanWord = word.trim();
      if (!cleanWord) continue;
      const wordLower = cleanWord.toLowerCase();

      const ipas: Array<{ text: string; region?: 'us' | 'uk' }> = [];
      const seenIpa = new Set<string>();
      const senses: StandardizedSense[] = [];

      for (const [posKey, posObj] of Object.entries(posMap)) {
        for (const p of posObj.pronunciation ?? []) {
          const val = (p.value ?? '').trim();
          if (!val) continue;
          const formatted = `/${val.replace(/^\/|\/$/g, '')}/`;
          const variety = (p.variety ?? '').toUpperCase();
          const region: 'us' | 'uk' | undefined =
            variety === 'US' ? 'us' : variety === 'GB' || variety === 'UK' ? 'uk' : undefined;
          const key = `${region ?? ''}:${formatted}`;
          if (!seenIpa.has(key)) {
            seenIpa.add(key);
            ipas.push({ text: formatted, region });
          }
        }

        const glosses: string[] = [];
        const examples: Array<{ source: string }> = [];
        const synonyms = new Set<string>();
        const antonyms = new Set<string>();

        for (const s of (posObj.sense ?? []).slice(0, 8)) {
          const syn = s.synset ? synsets.get(s.synset) : undefined;
          if (!syn) continue;
          for (const d of syn.definition ?? []) {
            const clean = stripHtmlToPlainText(d);
            if (clean && glosses.length < 8) glosses.push(clean);
          }
          for (const ex of (syn.example ?? []).slice(0, 2)) {
            const rawEx = typeof ex === 'string' ? ex : ex.text ?? '';
            const cleanEx = stripHtmlToPlainText(rawEx);
            if (cleanEx && examples.length < 3) examples.push({ source: cleanEx });
          }
          for (const mem of syn.members ?? []) {
            if (mem.toLowerCase() !== wordLower && synonyms.size < 6) {
              synonyms.add(mem);
            }
          }
          for (const antId of s.antonym ?? []) {
            const antWord = senseIdToWord.get(antId);
            if (antWord && antWord.toLowerCase() !== wordLower && antonyms.size < 6) {
              antonyms.add(antWord);
            }
          }
        }

        if (glosses.length > 0) {
          senses.push({
            pos: normalizePos(posKey),
            glosses,
            examples: examples.length > 0 ? examples : undefined,
            synonyms: synonyms.size > 0 ? Array.from(synonyms) : undefined,
            antonyms: antonyms.size > 0 ? Array.from(antonyms) : undefined,
          });
        }
      }

      if (senses.length === 0) continue;
      const existing = byWord.get(wordLower);
      if (existing) {
        existing.senses.push(...senses);
      } else {
        byWord.set(wordLower, {
          packId,
          targetLang: 'en',
          wordLower,
          headword: cleanWord,
          ipa: ipas.length > 0 ? ipas : undefined,
          senses,
        });
      }
    }
  }

  return Array.from(byWord.values());
}

// =============================================================================
// 3. EJDict TSV Zip + Kaikki kty-en-ja Zip -> Merged EnDictRecord[] (EN -> JA)
// =============================================================================

export function parseEjdictTxtZip(
  zipBytes: Uint8Array,
  packId = 'en-ja',
): Map<string, EnDictRecord> {
  const files = unzipSync(zipBytes);
  const byWord = new Map<string, EnDictRecord>();

  for (const [fname, bytes] of Object.entries(files)) {
    if (!fname.toLowerCase().endsWith('.txt')) continue;
    const text = strFromU8(bytes);
    for (const rawLine of text.split(/\r?\n/)) {
      const tab = rawLine.indexOf('\t');
      if (tab === -1) continue;
      const rawHead = rawLine.slice(0, tab).trim();
      const rawBody = rawLine.slice(tab + 1).trim();
      if (!rawHead || !rawBody) continue;

      const glosses = rawBody
        .split(' / ')
        .map((g) => stripHtmlToPlainText(g))
        .filter(Boolean)
        .slice(0, 8);
      if (glosses.length === 0) continue;

      for (const variant of rawHead.split(',')) {
        const headword = variant.trim();
        if (!headword) continue;
        const wordLower = headword.toLowerCase();
        const existing = byWord.get(wordLower);
        if (existing) {
          existing.senses[0]!.glosses = Array.from(
            new Set([...existing.senses[0]!.glosses, ...glosses]),
          ).slice(0, 8);
        } else {
          byWord.set(wordLower, {
            packId,
            targetLang: 'ja',
            wordLower,
            headword,
            senses: [{ pos: 'entry', glosses }],
          });
        }
      }
    }
  }

  return byWord;
}

export function mergeKaikkiEnJaZip(
  baseMap: Map<string, EnDictRecord>,
  ktyZipBytes: Uint8Array,
  packId = 'en-ja',
): EnDictRecord[] {
  const files = unzipSync(ktyZipBytes);
  const termFiles = Object.keys(files)
    .filter((f) => /(?:^|\/)term_bank_\d+\.json$/i.test(f))
    .sort();

  for (const fname of termFiles) {
    const bank = JSON.parse(strFromU8(files[fname]!)) as unknown[];
    if (!Array.isArray(bank)) continue;
    for (const row of bank) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const headword = stripHtmlToPlainText(String(row[0] ?? ''));
      if (!headword) continue;
      const wordLower = headword.toLowerCase();
      const pos = normalizePos(String(row[2] || row[3] || 'entry'));
      const rawGlosses = Array.isArray(row[5]) ? row[5] : [row[5]];
      const { glosses, examples } = extractYomitanGlossesAndExamples(rawGlosses);
      if (glosses.length === 0) continue;

      const sense: StandardizedSense = {
        pos,
        glosses,
        examples: examples.length > 0 ? examples : undefined,
      };
      const senseKey = `${sense.pos}|${sense.glosses.join('|')}`;
      const existing = baseMap.get(wordLower);
      if (existing) {
        const dup = existing.senses.some(
          (s) => `${s.pos}|${s.glosses.join('|')}` === senseKey,
        );
        if (!dup && existing.senses.length < 6) {
          existing.senses.push(sense);
        }
      } else {
        baseMap.set(wordLower, {
          packId,
          targetLang: 'ja',
          wordLower,
          headword,
          senses: [sense],
        });
      }
    }
  }

  return Array.from(baseMap.values());
}

// =============================================================================
// 4. CC-CEDICT -> Standardized ZhDictRecord[] (ZH -> EN)
// =============================================================================

export function cedictRecordToStandardized(
  rec: RawCedictStarterRow,
  packId = 'zh-en',
): ZhDictRecord | null {
  if (!rec.simplified || !rec.glosses?.length) return null;
  return {
    packId,
    targetLang: 'en',
    headword: rec.simplified.trim(),
    pinyin: rec.pinyin.trim(),
    senses: [{ pos: 'entry', glosses: rec.glosses.map((g) => stripHtmlToPlainText(g)).filter(Boolean) }],
  };
}

export function parseCedictText(rawText: string, packId = 'zh-en'): ZhDictRecord[] {
  const regex = /^(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+\/(.+)\/\s*$/;
  const out: ZhDictRecord[] = [];
  for (const line of rawText.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const m = line.match(regex);
    if (!m) continue;
    const headword = m[2]!.trim();
    const pinyin = m[3]!.trim();
    const glosses = m[4]!
      .split('/')
      .map((g) => stripHtmlToPlainText(g))
      .filter(Boolean);
    if (glosses.length === 0) continue;
    out.push({
      packId,
      targetLang: 'en',
      headword,
      pinyin,
      senses: [{ pos: 'entry', glosses }],
    });
  }
  return out;
}

// =============================================================================
// 5. Moedict Revised JSON -> Standardized Simplified Chinese ZhDictRecord[] (ZH -> ZH)
// =============================================================================

interface RawMoedictRevisedEntry {
  title?: string;
  heteronyms?: Array<{
    pinyin?: string;
    definitions?: Array<{
      def?: string;
      type?: string;
      example?: string[];
      quote?: string[];
      synonyms?: string;
      antonyms?: string;
    }>;
  }>;
}

function cleanMoedictField(raw?: string): string {
  if (!raw) return '';
  return toSimplifiedChinese(stripHtmlToPlainText(raw).replace(/[`~]/g, '').replace(/\s+/g, ' ').trim());
}

export function parseMoedictRevisedEntries(
  entries: RawMoedictRevisedEntry[],
  packId = 'zh-zh',
): ZhDictRecord[] {
  const out: ZhDictRecord[] = [];

  for (const item of entries) {
    const rawTitle = stripHtmlToPlainText(item.title ?? '').replace(/[`~]/g, '').trim();
    // Skip MOE private-use glyph placeholder entries like "{[8ff0]}"
    if (!rawTitle || rawTitle.includes('{[')) continue;
    const headword = toSimplifiedChinese(rawTitle);

    for (const h of item.heteronyms ?? []) {
      const senses: StandardizedSense[] = [];
      for (const d of (h.definitions ?? []).slice(0, 10)) {
        const def = cleanMoedictField(d.def);
        if (!def) continue;
        const pos = cleanMoedictField(d.type) || '释义';
        const examples = [...(d.example ?? []), ...(d.quote ?? [])]
          .slice(0, 2)
          .map((ex) => ({ source: cleanMoedictField(ex) }))
          .filter((e) => e.source.length > 0);
        const synonyms = d.synonyms
          ? cleanMoedictField(d.synonyms)
              .split(/[、,，\s]+/)
              .filter(Boolean)
              .slice(0, 6)
          : undefined;
        const antonyms = d.antonyms
          ? cleanMoedictField(d.antonyms)
              .split(/[、,，\s]+/)
              .filter(Boolean)
              .slice(0, 6)
          : undefined;

        senses.push({
          pos,
          glosses: [def],
          examples: examples.length > 0 ? examples : undefined,
          synonyms: synonyms && synonyms.length > 0 ? synonyms : undefined,
          antonyms: antonyms && antonyms.length > 0 ? antonyms : undefined,
        });
      }

      if (senses.length === 0) continue;
      const cleanPinyin = stripHtmlToPlainText(h.pinyin ?? '').replace(/[`~]/g, '').replace(/\s+/g, ' ').trim();
      out.push({
        packId,
        targetLang: 'zh',
        headword,
        pinyin: cleanPinyin || undefined,
        senses,
      });
    }
  }

  return out;
}

// =============================================================================
// 6. Kaikki / Yomitan Term Banks -> Standardized EnDictRecord / ZhDictRecord / JaDictRecord
// =============================================================================

function parseYomitanFilesToEn(
  files: Record<string, Uint8Array>,
  packId: string,
  targetLang: BaseLang,
): EnDictRecord[] {
  const termFiles = Object.keys(files)
    .filter((f) => /(?:^|\/)term_bank_\d+\.json$/i.test(f))
    .sort();
  const grouped = new Map<string, EnDictRecord>();

  for (const fname of termFiles) {
    const bank = JSON.parse(strFromU8(files[fname]!)) as unknown[];
    if (!Array.isArray(bank)) continue;
    for (const row of bank) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const headword = stripHtmlToPlainText(String(row[0] ?? ''));
      if (!headword) continue;
      const wordLower = headword.toLowerCase();
      const pos = normalizePos(String(row[2] || row[3] || 'entry'));
      const rank = Number(row[4] ?? 0);
      const rawGlosses = Array.isArray(row[5]) ? row[5] : [row[5]];
      const { glosses, examples } = extractYomitanGlossesAndExamples(rawGlosses);
      if (glosses.length === 0) continue;

      const sense: StandardizedSense = {
        pos,
        glosses,
        examples: examples.length > 0 ? examples : undefined,
      };
      const senseKey = `${sense.pos}|${sense.glosses.join('|')}`;
      const existing = grouped.get(wordLower);
      if (existing) {
        const dup = existing.senses.some((s) => `${s.pos}|${s.glosses.join('|')}` === senseKey);
        if (!dup && existing.senses.length < 8) existing.senses.push(sense);
        if (rank > (existing.rank ?? 0)) existing.rank = rank;
      } else {
        grouped.set(wordLower, {
          packId,
          targetLang,
          wordLower,
          headword,
          rank,
          senses: [sense],
        });
      }
    }
  }
  return Array.from(grouped.values());
}

function parseYomitanFilesToZh(
  files: Record<string, Uint8Array>,
  packId: string,
  targetLang: BaseLang,
): ZhDictRecord[] {
  const termFiles = Object.keys(files)
    .filter((f) => /(?:^|\/)term_bank_\d+\.json$/i.test(f))
    .sort();

  const grouped = new Map<string, ZhDictRecord>();

  for (const fname of termFiles) {
    const bank = JSON.parse(strFromU8(files[fname]!)) as unknown[];
    if (!Array.isArray(bank)) continue;
    for (const row of bank) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const expr = stripHtmlToPlainText(String(row[0] ?? ''));
      if (!expr) continue;
      const reading = stripHtmlToPlainText(String(row[1] ?? ''));
      const pos = normalizePos(String(row[2] || row[3] || 'entry'));
      const rank = Number(row[4] ?? 0);
      const rawGlosses = Array.isArray(row[5]) ? row[5] : [row[5]];
      const { glosses, examples } = extractYomitanGlossesAndExamples(rawGlosses);
      if (glosses.length === 0) continue;

      const headword = toSimplifiedChinese(expr);
      const key = `${headword}|${reading}`;

      const sense: StandardizedSense = {
        pos,
        glosses,
        examples: examples.length > 0 ? examples : undefined,
      };
      const senseKey = `${sense.pos}|${sense.glosses.join('|')}`;
      const existing = grouped.get(key);
      if (existing) {
        const dup = existing.senses.some(
          (s) => `${s.pos}|${s.glosses.join('|')}` === senseKey,
        );
        if (!dup && existing.senses.length < 8) existing.senses.push(sense);
        if (rank > (existing.rank ?? 0)) existing.rank = rank;
      } else {
        grouped.set(key, {
          packId,
          targetLang,
          headword,
          pinyin: reading || undefined,
          rank,
          senses: [sense],
        });
      }
    }
  }

  return Array.from(grouped.values());
}

export function parseYomitanZipToZh(
  zipBytes: Uint8Array,
  packId: string,
  targetLang: BaseLang,
): ZhDictRecord[] {
  return parseYomitanFilesToZh(unzipSync(zipBytes), packId, targetLang);
}

const KANA_ONLY_RE = /^[ぁ-ゟァ-ヿー]+$/;

function parseYomitanFilesToJa(
  files: Record<string, Uint8Array>,
  packId: string,
  targetLang: BaseLang,
  readingIndex?: Map<string, string>,
): JaDictRecord[] {
  const termFiles = Object.keys(files)
    .filter((f) => /(?:^|\/)term_bank_\d+\.json$/i.test(f))
    .sort();

  const grouped = new Map<string, JaDictRecord>();

  for (const fname of termFiles) {
    const bank = JSON.parse(strFromU8(files[fname]!)) as unknown[];
    if (!Array.isArray(bank)) continue;
    for (const row of bank) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const expression = stripHtmlToPlainText(String(row[0] ?? ''));
      if (!expression) continue;
      const rawReading = stripHtmlToPlainText(String(row[1] ?? ''));
      const reading =
        rawReading ||
        readingIndex?.get(expression) ||
        (KANA_ONLY_RE.test(expression) ? expression : '');
      const defTags = stripHtmlToPlainText(String(row[2] ?? ''));
      const rawRules = stripHtmlToPlainText(String(row[3] ?? ''));
      const rank = Number(row[4] ?? 0);
      const rawGlosses = Array.isArray(row[5]) ? row[5] : [row[5]];
      const { glosses, examples } = extractYomitanGlossesAndExamples(rawGlosses);
      if (glosses.length === 0) continue;

      const tagsList = defTags.split(/\s+/).filter(Boolean);
      const isCommon = tagsList.includes('⭐') || tagsList.includes('common') || tagsList.includes('P');
      const posToken = tagsList.find((t) => t !== '⭐' && t !== 'common' && t !== 'P') || rawRules || 'entry';
      const grammarTags = rawRules ? rawRules.split(/\s+/).filter(Boolean) : [];

      const normGlosses = targetLang === 'zh' ? glosses.map(toSimplifiedChinese) : glosses;
      const normExamples =
        examples.length > 0
          ? targetLang === 'zh'
            ? examples.map((ex) => ({
                source: ex.source,
                translation: ex.translation ? toSimplifiedChinese(ex.translation) : undefined,
              }))
            : examples
          : undefined;

      const sense: StandardizedSense = {
        pos: normalizePos(posToken),
        glosses: normGlosses,
        examples: normExamples,
      };
      const senseKey = `${sense.pos}|${sense.glosses.join('|')}`;
      const key = `${expression}|${reading}`;
      const existing = grouped.get(key);
      if (existing) {
        const dup = existing.senses.some(
          (s) => `${s.pos}|${s.glosses.join('|')}` === senseKey,
        );
        if (!dup && existing.senses.length < 8) existing.senses.push(sense);
        if (isCommon && !existing.badges?.some((b) => b.scale === 'common')) {
          existing.badges = [...(existing.badges ?? []), { scale: 'common', label: 'Common' }];
        }
        if (rank > (existing.rank ?? 0)) existing.rank = rank;
        if (grammarTags.length > 0) {
          existing.grammarTags = Array.from(new Set([...(existing.grammarTags ?? []), ...grammarTags]));
        }
      } else {
        grouped.set(key, {
          packId,
          targetLang,
          expression,
          reading,
          grammarTags: grammarTags.length > 0 ? grammarTags : undefined,
          badges: isCommon ? [{ scale: 'common', label: 'Common' }] : undefined,
          rank,
          senses: [sense],
        });
      }
    }
  }

  return Array.from(grouped.values());
}

export function parseYomitanZipToJa(
  zipBytes: Uint8Array,
  packId: string,
  targetLang: BaseLang,
  readingIndex?: Map<string, string>,
): JaDictRecord[] {
  return parseYomitanFilesToJa(unzipSync(zipBytes), packId, targetLang, readingIndex);
}

/**
 * Extracts a lightweight `expression -> kana reading` map from a pitch-accent zip
 * so Japanese dictionaries without native kana readings (e.g. Kaikki JA->ZH) index full readings once at download time.
 */
export function buildJaReadingIndexFromPitchZip(zipBytes: Uint8Array): Map<string, string> {
  const map = new Map<string, string>();
  for (const rec of parseKanjiumPitchZip(zipBytes, '_reading_index')) {
    if (rec.expression && rec.reading && !map.has(rec.expression)) {
      map.set(rec.expression, rec.reading);
    }
  }
  return map;
}

// =============================================================================
// 7. Enrichment Parsers -> Provider-Agnostic packId-scoped Enrichment Records
// =============================================================================

function parsePitchFiles(
  files: Record<string, Uint8Array>,
  packId: string,
): JaPitchAccentRecord[] {
  const metaFiles = Object.keys(files)
    .filter((f) => /(?:^|\/)term_meta_bank_\d+\.json$/i.test(f))
    .sort();

  const grouped = new Map<string, JaPitchAccentRecord>();

  for (const fname of metaFiles) {
    const bank = JSON.parse(strFromU8(files[fname]!)) as unknown[];
    if (!Array.isArray(bank)) continue;
    for (const row of bank) {
      if (!Array.isArray(row) || row.length < 3 || row[1] !== 'pitch') continue;
      const expression = stripHtmlToPlainText(String(row[0] ?? ''));
      const data = row[2] as { reading?: string; pitches?: Array<{ position?: number }> } | null;
      if (!expression || !data) continue;
      const reading = stripHtmlToPlainText(String(data.reading ?? expression));
      const positions = (data.pitches ?? [])
        .map((p) => p.position)
        .filter((n): n is number => typeof n === 'number' && n >= 0);
      if (positions.length === 0) continue;

      const key = `${expression}|${reading}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.positions = Array.from(new Set([...existing.positions, ...positions]));
      } else {
        grouped.set(key, {
          packId,
          expression,
          reading,
          positions: Array.from(new Set(positions)),
        });
      }
    }
  }

  return Array.from(grouped.values());
}

export function parseKanjiumPitchZip(
  zipBytes: Uint8Array,
  packId = 'meta-ja-pitch',
): JaPitchAccentRecord[] {
  return parsePitchFiles(unzipSync(zipBytes), packId);
}

function parseKanjiFiles(
  files: Record<string, Uint8Array>,
  packId: string,
): JaKanjiRecord[] {
  const kanjiFiles = Object.keys(files)
    .filter((f) => /(?:^|\/)kanji_bank_\d+\.json$/i.test(f))
    .sort();

  const out: JaKanjiRecord[] = [];
  for (const fname of kanjiFiles) {
    const bank = JSON.parse(strFromU8(files[fname]!)) as unknown[];
    if (!Array.isArray(bank)) continue;
    for (const row of bank) {
      if (!Array.isArray(row) || row.length < 5) continue;
      const literal = String(row[0] ?? '').trim();
      if (!literal) continue;
      const onyomi = String(row[1] ?? '').split(/\s+/).filter(Boolean);
      const kunyomi = String(row[2] ?? '').split(/\s+/).filter(Boolean);
      const meanings = Array.isArray(row[4])
        ? row[4].map((m) => stripHtmlToPlainText(String(m))).filter(Boolean)
        : [];
      const stats = (row[5] && typeof row[5] === 'object' ? row[5] : {}) as Record<string, string>;

      out.push({
        packId,
        literal,
        meanings,
        onyomi,
        kunyomi,
        jlpt: Number(stats.jlpt) || undefined,
        grade: Number(stats.grade) || undefined,
        strokeCount: Number(stats.strokes) || undefined,
        frequencyRank: Number(stats.freq) || undefined,
      });
    }
  }
  return out;
}

export function parseKanjidicZip(
  zipBytes: Uint8Array,
  packId = 'meta-ja-kanji',
): JaKanjiRecord[] {
  return parseKanjiFiles(unzipSync(zipBytes), packId);
}

function parseEnIpaFiles(
  files: Record<string, Uint8Array>,
  packId: string,
): EnPhoneticRecord[] {
  const metaFiles = Object.keys(files)
    .filter((f) => /(?:^|\/)term_meta_bank_\d+\.json$/i.test(f))
    .sort();

  const byWord = new Map<string, EnPhoneticRecord>();

  for (const fname of metaFiles) {
    const bank = JSON.parse(strFromU8(files[fname]!)) as unknown[];
    if (!Array.isArray(bank)) continue;
    for (const row of bank) {
      if (!Array.isArray(row) || row.length < 3 || row[1] !== 'ipa') continue;
      const word = stripHtmlToPlainText(String(row[0] ?? '')).toLowerCase();
      const data = row[2] as {
        transcriptions?: Array<{ ipa?: string; tags?: string[] }>;
      } | null;
      if (!word || !data?.transcriptions?.length) continue;

      const tagged: Array<{ text: string; region: 'us' | 'uk' }> = [];
      const untagged: Array<{ text: string }> = [];
      const seenRegions = new Set<string>();
      const seenText = new Set<string>();

      for (const tr of data.transcriptions) {
        const text = stripHtmlToPlainText(tr.ipa ?? '');
        if (!text) continue;
        const tags = (tr.tags ?? []).join(' ').toLowerCase();
        const region: 'us' | 'uk' | undefined =
          tags.includes('🇺🇸') || tags.includes('us') || tags.includes('general american')
            ? 'us'
            : tags.includes('🇬🇧') || tags.includes('🏴') || tags.includes('uk') || tags.includes('rp')
              ? 'uk'
              : undefined;
        if (region) {
          if (!seenRegions.has(region)) {
            seenRegions.add(region);
            tagged.push({ text, region });
          }
        } else if (!seenText.has(text) && untagged.length < 2) {
          seenText.add(text);
          untagged.push({ text });
        }
      }

      const ipas: Array<{ text: string; region?: 'us' | 'uk' }> =
        tagged.length > 0 ? tagged : untagged;
      if (ipas.length === 0) continue;

      if (!byWord.has(word)) {
        byWord.set(word, { packId, wordLower: word, ipas });
      }
    }
  }

  return Array.from(byWord.values());
}

export function parseKaikkiEnIpaZip(
  zipBytes: Uint8Array,
  packId = 'meta-en-ipa',
): EnPhoneticRecord[] {
  return parseEnIpaFiles(unzipSync(zipBytes), packId);
}

function parseFrequencyFiles(
  files: Record<string, Uint8Array>,
  packId: string,
  lang: BaseLang,
): WordFrequencyRecord[] {
  const metaFiles = Object.keys(files)
    .filter((f) => /(?:^|\/)term_meta_bank_\d+\.json$/i.test(f))
    .sort();

  const out: WordFrequencyRecord[] = [];
  for (const fname of metaFiles) {
    const bank = JSON.parse(strFromU8(files[fname]!)) as unknown[];
    if (!Array.isArray(bank)) continue;
    for (const row of bank) {
      if (!Array.isArray(row) || row.length < 3 || row[1] !== 'freq') continue;
      const rawTerm = stripHtmlToPlainText(String(row[0] ?? ''));
      if (!rawTerm) continue;
      const term = lang === 'en' ? rawTerm.toLowerCase() : rawTerm;
      const data = row[2];
      let reading: string | undefined;
      let label = '';
      let rank: number | undefined;

      if (typeof data === 'number') {
        rank = data;
        label = `Freq #${data}`;
      } else if (typeof data === 'string') {
        label = `Freq ${stripHtmlToPlainText(data)}`;
      } else if (data && typeof data === 'object') {
        const obj = data as {
          reading?: string;
          displayValue?: string;
          value?: number;
          frequency?: { displayValue?: string; value?: number } | number;
        };
        if (typeof obj.reading === 'string' && obj.reading.trim()) {
          reading = stripHtmlToPlainText(obj.reading);
        }
        const inner = obj.frequency;
        if (typeof inner === 'number') {
          rank = inner;
          label = `Freq #${inner}`;
        } else if (inner && typeof inner === 'object') {
          rank = inner.value;
          label = `Freq ${stripHtmlToPlainText(String(inner.displayValue ?? inner.value ?? ''))}`.trim();
        } else if (obj.displayValue || obj.value !== undefined) {
          rank = obj.value;
          label = `Freq ${stripHtmlToPlainText(String(obj.displayValue ?? obj.value))}`.trim();
        }
      }

      if (!label) continue;
      out.push({
        packId,
        lang,
        term,
        reading,
        badge: { scale: 'freq', label, rank },
      });
    }
  }
  return out;
}

// =============================================================================
// 8. Generic User-Imported Yomitan Archive -> One-Time Normalization into Canonical Tables
// =============================================================================

function normalizeArchiveBaseLang(code?: string, fallback: BaseLang = 'ja'): BaseLang {
  const lower = (code ?? '').toLowerCase();
  if (lower.startsWith('zh')) return 'zh';
  if (lower.startsWith('en')) return 'en';
  if (lower.startsWith('ja') || lower.startsWith('jp')) return 'ja';
  return fallback;
}

export interface NormalizedImportedArchive {
  title: string;
  version: string;
  category: 'dictionary' | 'enrichment';
  sourceLang: BaseLang;
  targetLang?: BaseLang;
  enRecords: EnDictRecord[];
  zhRecords: ZhDictRecord[];
  jaRecords: JaDictRecord[];
  enPhonetics: EnPhoneticRecord[];
  jaPitches: JaPitchAccentRecord[];
  jaKanjis: JaKanjiRecord[];
  frequencies: WordFrequencyRecord[];
}

/**
 * Extracts and normalizes any user-imported Yomitan/Yomichan `.zip` archive once at import time
 * into Glossa's provider-agnostic IndexedDB record types.
 */
export function parseYomitanArchiveToStandardized(
  zipBytes: Uint8Array,
  packId: string,
  fallbackName = 'Imported Dictionary',
): NormalizedImportedArchive {
  const files = unzipSync(zipBytes);
  const indexBytes = files['index.json'];
  if (!indexBytes) {
    throw new Error('Invalid archive: missing index.json');
  }

  const indexJson = JSON.parse(strFromU8(indexBytes)) as {
    title?: string;
    revision?: string;
    sourceLanguage?: string;
    targetLanguage?: string;
  };

  const title = stripHtmlToPlainText(indexJson.title || fallbackName) || fallbackName;
  const version = stripHtmlToPlainText(String(indexJson.revision || '1')) || '1';
  const sourceLang = normalizeArchiveBaseLang(indexJson.sourceLanguage, 'ja');
  const targetLang = normalizeArchiveBaseLang(indexJson.targetLanguage, 'en');

  const enRecords = sourceLang === 'en' ? parseYomitanFilesToEn(files, packId, targetLang) : [];
  const zhRecords = sourceLang === 'zh' ? parseYomitanFilesToZh(files, packId, targetLang) : [];
  const jaRecords = sourceLang === 'ja' ? parseYomitanFilesToJa(files, packId, targetLang) : [];

  const enPhonetics = parseEnIpaFiles(files, packId);
  const jaPitches = parsePitchFiles(files, packId);
  const jaKanjis = parseKanjiFiles(files, packId);
  const frequencies = parseFrequencyFiles(files, packId, sourceLang);

  const hasDictEntries = enRecords.length + zhRecords.length + jaRecords.length > 0;

  return {
    title,
    version,
    category: hasDictEntries ? 'dictionary' : 'enrichment',
    sourceLang,
    targetLang: hasDictEntries ? targetLang : undefined,
    enRecords,
    zhRecords,
    jaRecords,
    enPhonetics,
    jaPitches,
    jaKanjis,
    frequencies,
  };
}
