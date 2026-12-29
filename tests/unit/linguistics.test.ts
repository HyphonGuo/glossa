import { describe, expect, it } from 'vitest';
import { classifySelection, extractContextSentence } from '../../src/linguistics/classifier';
import { deinflectEn, parseEcdictExchange } from '../../src/linguistics/deinflect-en';
import { deinflectJa, parseJotobaFurigana } from '../../src/linguistics/deinflect-ja';
import { detectLanguage } from '../../src/linguistics/lang-detect';
import { formatPosForSourceLang } from '../../src/linguistics/pos';
import {
  formatToneMarkedPinyin,
  parsePinyin,
  toSimplifiedChinese,
} from '../../src/linguistics/zh-normalizer';

describe('Selection Classifier (Intl.Segmenter)', () => {
  it('routes single English words, contractions, and hyphenated compounds to dictionary mode', () => {
    expect(classifySelection('ephemeral', 'en').initialMode).toBe('dictionary');
    expect(classifySelection('"resilient."', 'en')).toMatchObject({
      normalizedText: 'resilient',
      initialMode: 'dictionary',
    });
    expect(classifySelection('well-known', 'en').initialMode).toBe('dictionary');
    expect(classifySelection("don't", 'en').initialMode).toBe('dictionary');
  });

  it('routes multi-word English phrases and sentences to translation mode', () => {
    expect(classifySelection('hello world', 'en').initialMode).toBe('translation');
    expect(classifySelection('This is a full sentence.', 'en').initialMode).toBe('translation');
  });

  it('classifies Chinese words vs full sentences accurately', () => {
    expect(classifySelection('自然语言', 'zh').initialMode).toBe('dictionary');
    expect(classifySelection('学习', 'zh').initialMode).toBe('dictionary');
    expect(classifySelection('学习。', 'zh')).toMatchObject({
      normalizedText: '学习',
      initialMode: 'dictionary',
    });
    expect(classifySelection('好，走', 'zh').initialMode).toBe('translation');
    expect(classifySelection('今天天气非常好，我们去公园散步吧。', 'zh').initialMode).toBe('translation');
  });

  it('treats Japanese inflected predicates as single dictionary lookups while routing clauses to translation', () => {
    const inflected = classifySelection('食べさせられた', 'ja');
    expect(inflected.initialMode).toBe('dictionary');

    const sentence = classifySelection('毎日朝ごはんを食べます。', 'ja');
    expect(sentence.initialMode).toBe('translation');
  });

  it('extracts a bounded surrounding context sentence', () => {
    const block = 'First sentence here. The ephemeral beauty of cherry blossoms fades fast. Third sentence.';
    const ctx = extractContextSentence(block, 'ephemeral', 'en');
    expect(ctx).toContain('ephemeral beauty');
    expect(ctx).not.toContain('Third sentence');
  });
});

describe('Kanji-Only Language Disambiguation (ZH vs JA)', () => {
  it('disambiguates Kanji-only word as JA when surrounding sentence contains kana', () => {
    const res = detectLanguage({
      text: '勉強',
      contextSentence: '毎日日本語を勉強しています。',
      pageLang: 'en', // intentionally misleading html lang
    });
    expect(res.lang).toBe('ja');
    expect(res.isAmbiguousKanji).toBe(true);
  });

  it('disambiguates Kanji-only word as ZH when surrounding sentence has Chinese particles/Simplified hanzi', () => {
    const res = detectLanguage({
      text: '经济',
      contextSentence: '这几年全球经济的发展速度非常快。',
      pageLang: 'en',
    });
    expect(res.lang).toBe('zh-Hans');
    expect(res.isAmbiguousKanji).toBe(true);
  });

  it('uses Shinjitai characters and Chromium LanguageDetector signal cleanly', () => {
    const shinjitai = detectLanguage({
      text: '図書館',
      contextSentence: '駅前図書館',
    });
    expect(shinjitai.lang).toBe('ja');

    const detectorDriven = detectLanguage({
      text: '手紙',
      contextSentence: '手紙',
      builtInDetectedLang: 'ja',
      builtInDetectedConfidence: 0.88,
    });
    expect(detectorDriven.lang).toBe('ja');
  });
});

describe('English, Japanese & Chinese Linguistics', () => {
  it('lemmatizes irregular and regular English inflections + parses ECDICT exchange', () => {
    expect(deinflectEn('went').some((c) => c.lemma === 'go')).toBe(true);
    expect(deinflectEn('children').some((c) => c.lemma === 'child')).toBe(true);
    expect(deinflectEn('running').some((c) => c.lemma === 'run')).toBe(true);
    expect(deinflectEn('studies').some((c) => c.lemma === 'study')).toBe(true);

    const exch = parseEcdictExchange('0:run/1:p');
    expect(exch.lemma).toBe('run');
    expect(exch.tags).toContain('past');
  });

  it('recursively deinflects complex Japanese verb and adjective conjugation chains', () => {
    const chain = deinflectJa('食べさせられなかった');
    const eat = chain.find((c) => c.lemma === '食べる');
    expect(eat).toBeDefined();
    expect(eat?.tags).toContain('past');
    expect(eat?.tags).toContain('negative');

    expect(deinflectJa('飲みませんでした').some((c) => c.lemma === '飲む')).toBe(true);
    expect(deinflectJa('行っていた').some((c) => c.lemma === '行く')).toBe(true);
    expect(deinflectJa('高かった').some((c) => c.lemma === '高い')).toBe(true);
    expect(deinflectJa('来て').some((c) => c.lemma === '来る')).toBe(true);

    const furigana = parseJotobaFurigana('[天気|てん|き]です');
    expect(furigana).toEqual([
      { base: '天', ruby: 'てん' },
      { base: '気', ruby: 'き' },
      { base: 'です' },
    ]);
  });

  it('normalizes Chinese to Simplified and parses numbered Pinyin with accurate tone marks', () => {
    expect(toSimplifiedChinese('電腦翻譯')).toBe('电脑翻译');

    const syllables = parsePinyin('zhong1 guo2 lv3 xing2 de5');
    expect(syllables.map((s) => s.tone)).toEqual([1, 2, 3, 2, 5]);
    expect(formatToneMarkedPinyin(syllables)).toBe('zhōng guó lǚ xíng de');

    // Connected tone-marked Pinyin from Moedict (e.g., "màncháng") splits per syllable
    const connected = parsePinyin('màncháng');
    expect(connected).toEqual([
      { text: 'màn', tone: 4 },
      { text: 'cháng', tone: 2 },
    ]);
    expect(parsePinyin("zhōngguó xī'ān").map((s) => [s.text, s.tone])).toEqual([
      ['zhōng', 1],
      ['guó', 2],
      ['xī', 1],
      ['ān', 1],
    ]);
  });

  it('formats POS badges in the entry source language (English, Chinese, Japanese)', () => {
    // English source -> full lowercase English labels
    expect(formatPosForSourceLang('n.', 'en')).toBe('noun');
    expect(formatPosForSourceLang('vt.', 'en')).toBe('verb');
    expect(formatPosForSourceLang('adj', 'en')).toBe('adjective');
    expect(formatPosForSourceLang('adv', 'en')).toBe('adverb');

    // Chinese source -> full Chinese POS names
    expect(formatPosForSourceLang('noun', 'zh-Hans')).toBe('名词');
    expect(formatPosForSourceLang('动', 'zh-Hans')).toBe('动词');
    expect(formatPosForSourceLang('adj', 'zh-Hans')).toBe('形容词');
    expect(formatPosForSourceLang('entry', 'zh-Hans')).toBe('释义');

    // Japanese source -> authentic Japanese grammatical terms (including all Kaikki tags)
    expect(formatPosForSourceLang('noun', 'ja')).toBe('名詞');
    expect(formatPosForSourceLang('v1', 'ja')).toBe('一段動詞');
    expect(formatPosForSourceLang('v5r', 'ja')).toBe('五段動詞');
    expect(formatPosForSourceLang('adj-na', 'ja')).toBe('形容動詞');
    expect(formatPosForSourceLang('adj_noun', 'ja')).toBe('形容動詞');
    expect(formatPosForSourceLang('Na-adjective (keiyodoshi)', 'ja')).toBe('形容動詞');
    expect(formatPosForSourceLang('Noun · Suru verb', 'ja')).toBe('名詞 · サ変動詞');
    expect(formatPosForSourceLang('character', 'ja')).toBe('文字');
    expect(formatPosForSourceLang('affix', 'ja')).toBe('接辞');

    // Every single Kaikki tag localizes to non-ASCII script for JA and ZH
    const allKaikkiTags = [
      'abbrev', 'adj', 'adj_noun', 'adnominal', 'adv', 'affix', 'article', 'character',
      'classifier', 'combining_form', 'conj', 'contraction', 'counter', 'det', 'interfix',
      'intj', 'n', 'name', 'non-lemma', 'num', 'particle', 'phrase', 'postp', 'prefix',
      'prep', 'pron', 'proverb', 'punct', 'romanization', 'suffix', 'syllable', 'symbol',
      'unknown', 'v',
    ];
    for (const tag of allKaikkiTags) {
      expect(formatPosForSourceLang(tag, 'ja')).not.toMatch(/^[a-z_-]+$/i);
      expect(formatPosForSourceLang(tag, 'zh-Hans')).not.toMatch(/^[a-z_-]+$/i);
    }
  });
});
