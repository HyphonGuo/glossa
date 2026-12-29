import type { LookupMode } from '../core/models';
import { deinflectJa } from './deinflect-ja';

export interface ScriptProfile {
  latin: number;
  han: number;
  hiragana: number;
  katakana: number;
  digits: number;
  totalLetters: number;
  isKanjiOnly: boolean;
  hasKana: boolean;
}

export interface SelectionClassification {
  normalizedText: string;
  initialMode: LookupMode;
  scriptProfile: ScriptProfile;
  wordCount: number;
  reason:
    | 'single_word'
    | 'inflected_ja_word'
    | 'cjk_short_compound'
    | 'multi_word'
    | 'sentence_punctuation'
    | 'length_limit';
}

const EDGE_STRIP_REGEX =
  /^[\s"'`“”‘’「」『』【】《》〈〉（）()\[\]{}<>.,;:!?。，、；：！？—–-]+|[\s"'`“”‘’「」『』【】《》〈〉（）()\[\]{}<>.,;:!?。，、；：！？—–-]+$/g;

const INTERNAL_SENTENCE_PUNCT_REGEX = /[.!?]\s|[。！？；;，,]/;

const JA_CLAUSE_PARTICLES = /^(?:は|が|を|に|で|と|へ|から|まで|より)$/;

export function analyzeScript(text: string): ScriptProfile {
  let latin = 0;
  let han = 0;
  let hiragana = 0;
  let katakana = 0;
  let digits = 0;

  for (const ch of text) {
    if (/\p{Script=Latin}/u.test(ch)) latin++;
    else if (/\p{Script=Han}/u.test(ch)) han++;
    else if (/\p{Script=Hiragana}/u.test(ch)) hiragana++;
    else if (/\p{Script=Katakana}/u.test(ch)) katakana++;
    else if (/[0-9０-９]/.test(ch)) digits++;
  }

  const totalLetters = latin + han + hiragana + katakana;
  const hasKana = hiragana + katakana > 0;
  const isKanjiOnly = han > 0 && latin === 0 && !hasKana;

  return {
    latin,
    han,
    hiragana,
    katakana,
    digits,
    totalLetters,
    isKanjiOnly,
    hasKana,
  };
}

export function normalizeSelection(raw: string): string {
  const collapsed = raw.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[ \t]+/g, ' ').trim();
  return collapsed.replace(EDGE_STRIP_REGEX, '').trim();
}

function segmentWordLike(text: string, locale: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter(locale, { granularity: 'word' });
    const words: string[] = [];
    for (const part of seg.segment(text)) {
      if (part.isWordLike) {
        words.push(part.segment);
      }
    }
    return words;
  }
  return text.split(/\s+/).filter(Boolean);
}

/**
 * Classifies a text selection across EN / ZH / JA into Dictionary Mode vs Translation Mode.
 */
export function classifySelection(rawText: string, langHint?: 'en' | 'zh' | 'ja'): SelectionClassification {
  const trimmed = rawText.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  const normalized = normalizeSelection(trimmed);
  const profile = analyzeScript(normalized || trimmed);

  if (!normalized) {
    return {
      normalizedText: trimmed,
      initialMode: 'translation',
      scriptProfile: profile,
      wordCount: 0,
      reason: 'multi_word',
    };
  }

  // Hard guard: multiline or internal sentence/clause punctuation -> Translation
  if (/[\n\r]/.test(trimmed) || INTERNAL_SENTENCE_PUNCT_REGEX.test(normalized)) {
    return {
      normalizedText: trimmed,
      initialMode: 'translation',
      scriptProfile: profile,
      wordCount: segmentWordLike(trimmed, langHint ?? 'en').length,
      reason: 'sentence_punctuation',
    };
  }

  const isMostlyLatin = profile.latin >= profile.han + profile.hiragana + profile.katakana && profile.latin > 0;

  if (isMostlyLatin) {
    if (normalized.length > 32) {
      return {
        normalizedText: normalized,
        initialMode: 'translation',
        scriptProfile: profile,
        wordCount: segmentWordLike(normalized, 'en').length,
        reason: 'length_limit',
      };
    }

    // Preserve hyphenated single words (e.g., "well-known") & contractions (e.g., "don't")
    if (/^[a-zA-Z]+(?:['’-][a-zA-Z]+)*$/.test(normalized)) {
      return {
        normalizedText: normalized,
        initialMode: 'dictionary',
        scriptProfile: profile,
        wordCount: 1,
        reason: 'single_word',
      };
    }

    const words = segmentWordLike(normalized, 'en');
    return {
      normalizedText: normalized,
      initialMode: words.length === 1 ? 'dictionary' : 'translation',
      scriptProfile: profile,
      wordCount: words.length,
      reason: words.length === 1 ? 'single_word' : 'multi_word',
    };
  }

  // CJK / Japanese handling
  const charCount = [...normalized].length;
  if (charCount > 10 || /\s/.test(normalized)) {
    return {
      normalizedText: normalized,
      initialMode: 'translation',
      scriptProfile: profile,
      wordCount: segmentWordLike(normalized, profile.hasKana || langHint === 'ja' ? 'ja' : 'zh').length,
      reason: charCount > 10 ? 'length_limit' : 'multi_word',
    };
  }

  const isJapanese = profile.hasKana || langHint === 'ja';
  const locale = isJapanese ? 'ja' : 'zh';
  const words = segmentWordLike(normalized, locale);

  if (words.length <= 1) {
    return {
      normalizedText: normalized,
      initialMode: 'dictionary',
      scriptProfile: profile,
      wordCount: words.length,
      reason: 'single_word',
    };
  }

  // Japanese inflected predicate check: e.g., 食べさせられた segments into stem + auxiliaries
  if (isJapanese) {
    const hasInnerClauseBoundary =
      words.length >= 3 &&
      words.some((w, i) => i > 0 && i < words.length - 1 && JA_CLAUSE_PARTICLES.test(w));
    if (!hasInnerClauseBoundary) {
      const candidates = deinflectJa(normalized);
      if (candidates.length > 0) {
        return {
          normalizedText: normalized,
          initialMode: 'dictionary',
          scriptProfile: profile,
          wordCount: 1,
          reason: 'inflected_ja_word',
        };
      }
    }
    return {
      normalizedText: normalized,
      initialMode: 'translation',
      scriptProfile: profile,
      wordCount: words.length,
      reason: 'multi_word',
    };
  }

  // Chinese 2-4 char idioms/compounds that Intl.Segmenter occasionally splits into 2 morphemes
  if (profile.isKanjiOnly && charCount <= 4 && words.length === 2) {
    return {
      normalizedText: normalized,
      initialMode: 'dictionary',
      scriptProfile: profile,
      wordCount: words.length,
      reason: 'cjk_short_compound',
    };
  }

  return {
    normalizedText: normalized,
    initialMode: 'translation',
    scriptProfile: profile,
    wordCount: words.length,
    reason: 'multi_word',
  };
}

/**
 * Extracts a concise surrounding sentence (~maxLen chars) containing the selection offset.
 */
export function extractContextSentence(
  blockText: string,
  selectionText: string,
  langHint = 'en',
  maxLen = 280,
): string {
  const cleanBlock = blockText.replace(/\s+/g, ' ').trim();
  if (!cleanBlock) return '';

  const needle = selectionText.trim();
  const idx = needle ? cleanBlock.indexOf(needle) : 0;

  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter(langHint, { granularity: 'sentence' });
    for (const part of seg.segment(cleanBlock)) {
      const start = part.index;
      const end = start + part.segment.length;
      if (idx >= start && idx < end) {
        const sentence = part.segment.trim();
        return sentence.length > maxLen ? sliceAround(sentence, idx - start, maxLen) : sentence;
      }
    }
  }

  return cleanBlock.length > maxLen ? sliceAround(cleanBlock, Math.max(0, idx), maxLen) : cleanBlock;
}

function sliceAround(text: string, anchor: number, maxLen: number): string {
  const half = Math.floor(maxLen / 2);
  let start = Math.max(0, anchor - half);
  let end = Math.min(text.length, start + maxLen);
  if (end - start < maxLen) {
    start = Math.max(0, end - maxLen);
  }
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}
