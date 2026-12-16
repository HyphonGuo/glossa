import * as OpenCC from 'opencc-js';
import type { PinyinSyllable } from '../core/models';

type ConverterFn = (text: string) => string;

let cnToTwConverter: ConverterFn | null = null;
let twToCnConverter: ConverterFn | null = null;

function getCnToTw(): ConverterFn {
  if (!cnToTwConverter) {
    cnToTwConverter = OpenCC.Converter({ from: 'cn', to: 'tw' });
  }
  return cnToTwConverter;
}

function getTwToCn(): ConverterFn {
  if (!twToCnConverter) {
    twToCnConverter = OpenCC.Converter({ from: 'tw', to: 'cn' });
  }
  return twToCnConverter;
}

export function toTraditionalChinese(text: string): string {
  if (!text) return text;
  return getCnToTw()(text);
}

export function toSimplifiedChinese(text: string): string {
  if (!text) return text;
  return getTwToCn()(text);
}

/**
 * Detects whether a Chinese string is predominantly Simplified or Traditional
 * by comparing OpenCC round-trip differences.
 */
export function detectChineseScriptVariant(text: string): 'zh-Hans' | 'zh-Hant' | 'neutral' {
  if (!text) return 'neutral';
  const asSimp = toSimplifiedChinese(text);
  const asTrad = toTraditionalChinese(text);
  const simpDiffs = countDiffChars(text, asSimp);
  const tradDiffs = countDiffChars(text, asTrad);
  if (simpDiffs > tradDiffs) return 'zh-Hant';
  if (tradDiffs > simpDiffs) return 'zh-Hans';
  return 'neutral';
}

function countDiffChars(a: string, b: string): number {
  const len = Math.min(a.length, b.length);
  let diffs = Math.abs(a.length - b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) diffs++;
  }
  return diffs;
}

const TONE_MARKS: Record<string, [string, string, string, string, string]> = {
  a: ['ā', 'á', 'ǎ', 'à', 'a'],
  e: ['ē', 'é', 'ě', 'è', 'e'],
  i: ['ī', 'í', 'ǐ', 'ì', 'i'],
  o: ['ō', 'ó', 'ǒ', 'ò', 'o'],
  u: ['ū', 'ú', 'ǔ', 'ù', 'u'],
  ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ', 'ü'],
  A: ['Ā', 'Á', 'Ǎ', 'À', 'A'],
  E: ['Ē', 'É', 'Ě', 'È', 'E'],
  I: ['Ī', 'Í', 'Ǐ', 'Ì', 'I'],
  O: ['Ō', 'Ó', 'Ǒ', 'Ò', 'O'],
  U: ['Ū', 'Ú', 'Ǔ', 'Ù', 'U'],
  Ü: ['Ǖ', 'Ǘ', 'Ǚ', 'Ǜ', 'Ü'],
};

const TONE_CHAR_TO_NUM = new Map<string, 1 | 2 | 3 | 4>();
for (const forms of Object.values(TONE_MARKS)) {
  TONE_CHAR_TO_NUM.set(forms[0], 1);
  TONE_CHAR_TO_NUM.set(forms[1], 2);
  TONE_CHAR_TO_NUM.set(forms[2], 3);
  TONE_CHAR_TO_NUM.set(forms[3], 4);
}

/**
 * Apply Mandarin tone diacritic to a single syllable according to standard Pinyin rules:
 * 1. If 'a' or 'e' is present, it carries the mark.
 * 2. If 'ou' is present, 'o' carries the mark.
 * 3. Otherwise, the last vowel ('i', 'u', 'ü', 'o') carries the mark.
 */
function applyToneMark(base: string, tone: 1 | 2 | 3 | 4 | 5): string {
  const normalized = base.replace(/u:/gi, (m) => (m[0] === 'U' ? 'Ü' : 'ü')).replace(/v/g, 'ü').replace(/V/g, 'Ü');
  if (tone === 5) return normalized;

  const lower = normalized.toLowerCase();
  let targetIdx = -1;

  const aIdx = lower.indexOf('a');
  const eIdx = lower.indexOf('e');
  const ouIdx = lower.indexOf('ou');

  if (aIdx !== -1) {
    targetIdx = aIdx;
  } else if (eIdx !== -1) {
    targetIdx = eIdx;
  } else if (ouIdx !== -1) {
    targetIdx = ouIdx;
  } else {
    for (let i = lower.length - 1; i >= 0; i--) {
      const ch = lower[i];
      if (ch === 'i' || ch === 'o' || ch === 'u' || ch === 'ü') {
        targetIdx = i;
        break;
      }
    }
  }

  if (targetIdx === -1) return normalized;
  const char = normalized[targetIdx]!;
  const forms = TONE_MARKS[char];
  if (!forms) return normalized;
  return normalized.slice(0, targetIdx) + forms[tone - 1] + normalized.slice(targetIdx + 1);
}

const PINYIN_VOWEL_CHARS = 'aāáǎàeēéěèiīíǐìoōóǒòuūúǔùüǖǘǚǜAĀÁǍÀEĒÉĚÈIĪÍǏÌOŌÓǑÒUŪÚǓÙÜǕǗǙǛ';
const CONNECTED_PINYIN_SYLLABLE_RE = new RegExp(
  `(?:zh|ch|sh|[bpmfdtnlgkhjqxzcsryw])?[${PINYIN_VOWEL_CHARS}]+(?:ng(?![${PINYIN_VOWEL_CHARS}])|n(?![${PINYIN_VOWEL_CHARS}])|r(?![${PINYIN_VOWEL_CHARS}]))?`,
  'gi',
);

function detectToneNumber(syllable: string): 1 | 2 | 3 | 4 | 5 {
  for (const ch of syllable) {
    const t = TONE_CHAR_TO_NUM.get(ch);
    if (t) return t;
  }
  return 5;
}

/**
 * Parses either numbered Pinyin (e.g., "zhong1 guo2", "lv3 xing2", "de5")
 * or tone-marked Pinyin — spaced ("zhōng guó") OR connected ("màncháng", "xī'ān") —
 * into individual tone-indexed syllables.
 */
export function parsePinyin(input: string): PinyinSyllable[] {
  const trimmed = input.trim();
  if (!trimmed) return [];

  const tokens = trimmed.split(/[\s'’]+/).filter(Boolean);
  const result: PinyinSyllable[] = [];

  for (const token of tokens) {
    const numMatch = token.match(/^([a-zA-ZüÜ:]+)([1-5])$/);
    if (numMatch) {
      const rawBase = numMatch[1]!;
      const tone = Number(numMatch[2]!) as 1 | 2 | 3 | 4 | 5;
      result.push({
        text: applyToneMark(rawBase, tone),
        tone,
      });
      continue;
    }

    // Split connected tone-marked Pinyin (e.g., Moedict "màncháng" -> ["màn", "cháng"])
    const matches = token.match(CONNECTED_PINYIN_SYLLABLE_RE);
    if (matches && matches.length > 1 && matches.join('') === token) {
      for (const syl of matches) {
        result.push({ text: syl, tone: detectToneNumber(syl) });
      }
      continue;
    }

    result.push({ text: token, tone: detectToneNumber(token) });
  }

  return result;
}

export function formatToneMarkedPinyin(syllables: PinyinSyllable[]): string {
  return syllables.map((s) => s.text).join(' ');
}
