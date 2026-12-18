import { toBaseLang, type BaseLang, type ConcreteLang } from '../core/models';

type CanonicalPos =
  | 'noun'
  | 'proper_noun'
  | 'verb'
  | 'verb_ichidan'
  | 'verb_godan'
  | 'verb_suru'
  | 'verb_kuru'
  | 'adj'
  | 'adj_na'
  | 'adj_no'
  | 'adj_pn'
  | 'adv'
  | 'pron'
  | 'prep'
  | 'postp'
  | 'conj'
  | 'particle'
  | 'aux'
  | 'copula'
  | 'interj'
  | 'art'
  | 'det'
  | 'num'
  | 'counter'
  | 'onomatopoeia'
  | 'affix'
  | 'prefix'
  | 'suffix'
  | 'interfix'
  | 'combining_form'
  | 'contraction'
  | 'non_lemma'
  | 'phrase'
  | 'idiom'
  | 'proverb'
  | 'abbr'
  | 'character'
  | 'kanji'
  | 'syllable'
  | 'romanization'
  | 'symbol'
  | 'punct'
  | 'entry';

const LABELS: Record<BaseLang, Record<CanonicalPos, string>> = {
  en: {
    noun: 'noun',
    proper_noun: 'proper noun',
    verb: 'verb',
    verb_ichidan: 'verb',
    verb_godan: 'verb',
    verb_suru: 'verb',
    verb_kuru: 'verb',
    adj: 'adjective',
    adj_na: 'adjective',
    adj_no: 'adjective',
    adj_pn: 'adnominal',
    adv: 'adverb',
    pron: 'pronoun',
    prep: 'preposition',
    postp: 'postposition',
    conj: 'conjunction',
    particle: 'particle',
    aux: 'auxiliary',
    copula: 'copula',
    interj: 'interjection',
    art: 'article',
    det: 'determiner',
    num: 'numeral',
    counter: 'counter',
    onomatopoeia: 'onomatopoeia',
    affix: 'affix',
    prefix: 'prefix',
    suffix: 'suffix',
    interfix: 'interfix',
    combining_form: 'combining form',
    contraction: 'contraction',
    non_lemma: 'inflected form',
    phrase: 'phrase',
    idiom: 'idiom',
    proverb: 'proverb',
    abbr: 'abbreviation',
    character: 'character',
    kanji: 'kanji',
    syllable: 'syllable',
    romanization: 'romanization',
    symbol: 'symbol',
    punct: 'punctuation',
    entry: 'entry',
  },
  zh: {
    noun: '名词',
    proper_noun: '专有名词',
    verb: '动词',
    verb_ichidan: '动词',
    verb_godan: '动词',
    verb_suru: '动词',
    verb_kuru: '动词',
    adj: '形容词',
    adj_na: '形容词',
    adj_no: '形容词',
    adj_pn: '定语',
    adv: '副词',
    pron: '代词',
    prep: '介词',
    postp: '后置词',
    conj: '连词',
    particle: '助词',
    aux: '助动词',
    copula: '系词',
    interj: '叹词',
    art: '冠词',
    det: '限定词',
    num: '数词',
    counter: '量词',
    onomatopoeia: '拟声词',
    affix: '词缀',
    prefix: '前缀',
    suffix: '后缀',
    interfix: '中缀',
    combining_form: '构词成分',
    contraction: '缩约形',
    non_lemma: '屈折形式',
    phrase: '短语',
    idiom: '成语',
    proverb: '谚语',
    abbr: '缩略语',
    character: '汉字',
    kanji: '汉字',
    syllable: '音节',
    romanization: '罗马字',
    symbol: '符号',
    punct: '标点',
    entry: '释义',
  },
  ja: {
    noun: '名詞',
    proper_noun: '固有名詞',
    verb: '動詞',
    verb_ichidan: '一段動詞',
    verb_godan: '五段動詞',
    verb_suru: 'サ変動詞',
    verb_kuru: 'カ変動詞',
    adj: '形容詞',
    adj_na: '形容動詞',
    adj_no: 'の形容詞',
    adj_pn: '連体詞',
    adv: '副詞',
    pron: '代名詞',
    prep: '前置詞',
    postp: '後置詞',
    conj: '接続詞',
    particle: '助詞',
    aux: '助動詞',
    copula: '助動詞',
    interj: '感動詞',
    art: '冠詞',
    det: '限定詞',
    num: '数詞',
    counter: '助数詞',
    onomatopoeia: '擬音語',
    affix: '接辞',
    prefix: '接頭辞',
    suffix: '接尾辞',
    interfix: '間接辞',
    combining_form: '結合辞',
    contraction: '縮約形',
    non_lemma: '活用形',
    phrase: '表現',
    idiom: '慣用句',
    proverb: 'ことわざ',
    abbr: '略語',
    character: '文字',
    kanji: '漢字',
    syllable: '音節',
    romanization: 'ローマ字',
    symbol: '記号',
    punct: '記号',
    entry: '語義',
  },
};

const EXACT_MAP: Record<string, CanonicalPos> = {
  // Nouns
  n: 'noun',
  'n.': 'noun',
  noun: 'noun',
  'n-adv': 'noun',
  'n-t': 'noun',
  'n-pref': 'noun',
  'n-suf': 'noun',
  名: 'noun',
  名词: 'noun',
  名詞: 'noun',
  'proper noun': 'proper_noun',
  'n-pr': 'proper_noun',
  propn: 'proper_noun',
  name: 'proper_noun',
  专名: 'proper_noun',
  专有名词: 'proper_noun',
  固有名詞: 'proper_noun',

  // Verbs
  v: 'verb',
  'v.': 'verb',
  vt: 'verb',
  'vt.': 'verb',
  vi: 'verb',
  'vi.': 'verb',
  verb: 'verb',
  'transitive verb': 'verb',
  'intransitive verb': 'verb',
  动: 'verb',
  动词: 'verb',
  動詞: 'verb',
  他動詞: 'verb',
  自動詞: 'verb',

  // Japanese verb classes
  v1: 'verb_ichidan',
  'v1-s': 'verb_ichidan',
  ichidan: 'verb_ichidan',
  'ichidan verb': 'verb_ichidan',
  一段動詞: 'verb_ichidan',
  v5: 'verb_godan',
  v5u: 'verb_godan',
  'v5u-s': 'verb_godan',
  v5k: 'verb_godan',
  'v5k-s': 'verb_godan',
  v5g: 'verb_godan',
  v5s: 'verb_godan',
  v5t: 'verb_godan',
  v5n: 'verb_godan',
  v5b: 'verb_godan',
  v5m: 'verb_godan',
  v5r: 'verb_godan',
  'v5r-i': 'verb_godan',
  v5aru: 'verb_godan',
  godan: 'verb_godan',
  'godan verb': 'verb_godan',
  五段動詞: 'verb_godan',
  vs: 'verb_suru',
  'vs-s': 'verb_suru',
  'vs-i': 'verb_suru',
  'vs-c': 'verb_suru',
  suru: 'verb_suru',
  'suru verb': 'verb_suru',
  サ変動詞: 'verb_suru',
  vk: 'verb_kuru',
  'kuru verb': 'verb_kuru',
  カ変動詞: 'verb_kuru',
  vn: 'verb',
  vr: 'verb',
  vz: 'verb',
  cop: 'copula',
  'cop-da': 'copula',
  copula: 'copula',
  系词: 'copula',

  // Adjectives
  a: 'adj',
  'a.': 'adj',
  adj: 'adj',
  'adj.': 'adj',
  adjective: 'adj',
  'adj-i': 'adj',
  'adj-ix': 'adj',
  'adj-ku': 'adj',
  'adj-shiku': 'adj',
  'adj-kari': 'adj',
  'i-adjective': 'adj',
  iadjective: 'adj',
  形: 'adj',
  形容词: 'adj',
  形容詞: 'adj',
  'adj-na': 'adj_na',
  adj_noun: 'adj_na',
  'adj-t': 'adj_na',
  'adj-nari': 'adj_na',
  'na-adjective': 'adj_na',
  naadjective: 'adj_na',
  'adjectival noun': 'adj_na',
  形容動詞: 'adj_na',
  形容动词: 'adj_na',
  'adj-no': 'adj_no',
  'no-adjective': 'adj_no',
  の形容詞: 'adj_no',
  'adj-pn': 'adj_pn',
  'adj-f': 'adj_pn',
  adnominal: 'adj_pn',
  'pre-noun adjectival': 'adj_pn',
  定语: 'adj_pn',
  連体詞: 'adj_pn',

  // Adverbs
  r: 'adv',
  ad: 'adv',
  adv: 'adv',
  'adv.': 'adv',
  'adv-to': 'adv',
  adverb: 'adv',
  副: 'adv',
  副词: 'adv',
  副詞: 'adv',

  // Pronouns
  pn: 'pron',
  pron: 'pron',
  'pron.': 'pron',
  pronoun: 'pron',
  代: 'pron',
  代词: 'pron',
  代名詞: 'pron',

  // Prepositions & Postpositions
  prep: 'prep',
  'prep.': 'prep',
  preposition: 'prep',
  介: 'prep',
  介词: 'prep',
  前置詞: 'prep',
  postp: 'postp',
  postposition: 'postp',
  后置词: 'postp',
  後置詞: 'postp',

  // Conjunctions
  conj: 'conj',
  'conj.': 'conj',
  conjunction: 'conj',
  连: 'conj',
  连词: 'conj',
  接続詞: 'conj',

  // Particles & Auxiliaries
  prt: 'particle',
  particle: 'particle',
  助: 'particle',
  助词: 'particle',
  助詞: 'particle',
  aux: 'aux',
  'aux-v': 'aux',
  'aux-adj': 'aux',
  auxiliary: 'aux',
  'auxiliary verb': 'aux',
  助动: 'aux',
  助动词: 'aux',
  助動詞: 'aux',

  // Interjections
  int: 'interj',
  'int.': 'interj',
  intj: 'interj',
  interj: 'interj',
  interjection: 'interj',
  叹: 'interj',
  叹词: 'interj',
  感叹词: 'interj',
  感動詞: 'interj',
  感嘆詞: 'interj',

  // Articles & Determiners
  art: 'art',
  'art.': 'art',
  article: 'art',
  冠: 'art',
  冠词: 'art',
  冠詞: 'art',
  det: 'det',
  determiner: 'det',
  限定词: 'det',
  限定詞: 'det',

  // Numerals & Counters / Classifiers
  num: 'num',
  'num.': 'num',
  numeral: 'num',
  数: 'num',
  数词: 'num',
  数詞: 'num',
  ctr: 'counter',
  counter: 'counter',
  classifier: 'counter',
  'measure word': 'counter',
  量: 'counter',
  量词: 'counter',
  助数詞: 'counter',

  // Onomatopoeia, Affixes, Phrases, Idioms, Symbols, Characters
  onomatopoeia: 'onomatopoeia',
  拟声: 'onomatopoeia',
  拟声词: 'onomatopoeia',
  象声词: 'onomatopoeia',
  擬音語: 'onomatopoeia',
  擬態語: 'onomatopoeia',
  affix: 'affix',
  词缀: 'affix',
  接辞: 'affix',
  pref: 'prefix',
  prefix: 'prefix',
  前缀: 'prefix',
  词头: 'prefix',
  接頭辞: 'prefix',
  suf: 'suffix',
  suffix: 'suffix',
  后缀: 'suffix',
  词尾: 'suffix',
  接尾辞: 'suffix',
  interfix: 'interfix',
  中缀: 'interfix',
  間接辞: 'interfix',
  combining_form: 'combining_form',
  'combining form': 'combining_form',
  构词成分: 'combining_form',
  結合辞: 'combining_form',
  contraction: 'contraction',
  缩约形: 'contraction',
  縮約形: 'contraction',
  'non-lemma': 'non_lemma',
  'inflected form': 'non_lemma',
  屈折形式: 'non_lemma',
  活用形: 'non_lemma',
  exp: 'phrase',
  expression: 'phrase',
  phrase: 'phrase',
  短语: 'phrase',
  词组: 'phrase',
  表現: 'phrase',
  連語: 'phrase',
  idiom: 'idiom',
  chengyu: 'idiom',
  成语: 'idiom',
  慣用句: 'idiom',
  proverb: 'proverb',
  谚语: 'proverb',
  俗语: 'proverb',
  ことわざ: 'proverb',
  abbr: 'abbr',
  abbrev: 'abbr',
  abbreviation: 'abbr',
  acronym: 'abbr',
  缩略: 'abbr',
  缩略语: 'abbr',
  缩写: 'abbr',
  略語: 'abbr',
  character: 'character',
  char: 'character',
  文字: 'character',
  kanji: 'kanji',
  汉字: 'kanji',
  漢字: 'kanji',
  syllable: 'syllable',
  音节: 'syllable',
  音節: 'syllable',
  romanization: 'romanization',
  罗马字: 'romanization',
  ローマ字: 'romanization',
  symbol: 'symbol',
  符号: 'symbol',
  記号: 'symbol',
  punct: 'punct',
  punctuation: 'punct',
  标点: 'punct',
  entry: 'entry',
  'def.': 'entry',
  def: 'entry',
  unc: 'entry',
  unknown: 'entry',
  释义: 'entry',
  語義: 'entry',
};

function classifyPosToken(token: string): CanonicalPos | null {
  const clean = token.trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  const direct = EXACT_MAP[lower] ?? EXACT_MAP[clean];
  if (direct) return direct;

  // Pattern matching for descriptive POS strings (e.g. Jisho "Godan verb with 'ru' ending", "Na-adjective (keiyodoshi)")
  if (lower.includes('na-adjective') || lower.includes('keiyodoshi') || lower.includes('adjectival noun')) {
    return 'adj_na';
  }
  if (lower.includes('i-adjective') || lower.includes('keiyoushi')) {
    return 'adj';
  }
  if (lower.includes('no-adjective')) return 'adj_no';
  if (lower.includes('pre-noun adjectival')) return 'adj_pn';
  if (lower.includes('ichidan')) return 'verb_ichidan';
  if (lower.includes('godan')) return 'verb_godan';
  if (lower.includes('suru verb') || lower.includes('suru')) return 'verb_suru';
  if (lower.includes('kuru verb')) return 'verb_kuru';
  if (lower.includes('auxiliary')) return 'aux';
  if (lower.includes('proper noun')) return 'proper_noun';
  if (/\bverb\b/.test(lower)) return 'verb';
  if (/\bnoun\b/.test(lower)) return 'noun';
  if (/\badjective\b/.test(lower)) return 'adj';
  if (/\badverb\b/.test(lower)) return 'adv';
  if (/\bparticle\b/.test(lower)) return 'particle';
  if (/\bpronoun\b/.test(lower)) return 'pron';
  if (/\bpreposition\b/.test(lower)) return 'prep';
  if (/\bconjunction\b/.test(lower)) return 'conj';
  if (/\binterjection\b/.test(lower)) return 'interj';
  if (/\bcounter\b|\bclassifier\b/.test(lower)) return 'counter';
  if (/\bexpression\b|\bphrase\b/.test(lower)) return 'phrase';
  if (/\bidiomatic\b|\bidiom\b/.test(lower)) return 'idiom';
  if (/\bprefix\b/.test(lower)) return 'prefix';
  if (/\bsuffix\b/.test(lower)) return 'suffix';

  return null;
}

/**
 * Formats a dictionary part-of-speech string in the entry's source language:
 *  - English (`en`): "noun", "verb", "adjective", "adverb", ...
 *  - Chinese (`zh-Hans`): "名词", "动词", "形容词", "副词", "成语", ...
 *  - Japanese (`ja`): "名詞", "動詞", "一段動詞", "五段動詞", "形容詞", "形容動詞", ...
 */
export function formatPosForSourceLang(rawPos: string | undefined, sourceLang: ConcreteLang): string {
  const baseLang = toBaseLang(sourceLang);
  const raw = (rawPos ?? '').trim();
  if (!raw) return LABELS[baseLang].entry;

  const exact = EXACT_MAP[raw.toLowerCase()] ?? EXACT_MAP[raw];
  if (exact) return LABELS[baseLang][exact];

  // Handle compound POS strings (e.g. "Noun · Suru verb", "v1 / vt") before substring fallback
  if (/[·・/;]/.test(raw)) {
    const segments = raw.split(/\s*[·・/;]\s*/).filter(Boolean);
    const localized: string[] = [];
    for (const seg of segments) {
      const canonical = classifyPosToken(seg);
      const label = canonical ? LABELS[baseLang][canonical] : seg;
      if (!localized.includes(label)) localized.push(label);
    }
    if (localized.length > 0) return localized.join(' · ');
  }

  const single = classifyPosToken(raw);
  if (single) return LABELS[baseLang][single];

  return raw;
}
