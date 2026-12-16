import type { FuriganaSegment, InflectionInfo } from '../core/models';

/**
 * POS / grammar compatibility bitmasks inspired by Yomitan's rule deinflector.
 */
export const JA_RULE = {
  V1: 1 << 0,     // Ichidan verb (一段)
  V5: 1 << 1,     // Godan verb (五段)
  VS: 1 << 2,     // Suru verb (する)
  VK: 1 << 3,     // Kuru verb (来る / くる)
  ADJ_I: 1 << 4,  // i-adjective (い形容詞)
  IRU: 1 << 5,    // Auxiliary いる / て-stem
  ANY: 0b111111,
} as const;

interface DeinflectRule {
  kanaIn: string;
  kanaOut: string;
  rulesIn: number;
  rulesOut: number;
  reason: string;
}

const DEINFLECT_RULES: DeinflectRule[] = [
  // Polite (-ます family)
  { kanaIn: 'ませんでした', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V1, reason: 'polite negative past' },
  { kanaIn: 'ませんでした', kanaOut: '', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'polite negative past' },
  { kanaIn: 'ません', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V1, reason: 'polite negative' },
  { kanaIn: 'ました', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V1, reason: 'polite past' },
  { kanaIn: 'ます', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V1, reason: 'polite' },
  { kanaIn: 'ましょう', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V1, reason: 'polite volitional' },
  // Godan polite stems (い-row -> う-row)
  ...buildGodanMasuRules(),
  // Suru / Kuru polite & common forms
  { kanaIn: 'しませんでした', kanaOut: 'する', rulesIn: 0, rulesOut: JA_RULE.VS, reason: 'polite negative past' },
  { kanaIn: 'しません', kanaOut: 'する', rulesIn: 0, rulesOut: JA_RULE.VS, reason: 'polite negative' },
  { kanaIn: 'しました', kanaOut: 'する', rulesIn: 0, rulesOut: JA_RULE.VS, reason: 'polite past' },
  { kanaIn: 'します', kanaOut: 'する', rulesIn: 0, rulesOut: JA_RULE.VS, reason: 'polite' },
  { kanaIn: 'しない', kanaOut: 'する', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.VS, reason: 'negative' },
  { kanaIn: 'した', kanaOut: 'する', rulesIn: 0, rulesOut: JA_RULE.VS, reason: 'past' },
  { kanaIn: 'して', kanaOut: 'する', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.VS, reason: '-te' },
  { kanaIn: 'できる', kanaOut: 'する', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.VS, reason: 'potential' },
  { kanaIn: 'される', kanaOut: 'する', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.VS, reason: 'passive' },
  { kanaIn: 'させる', kanaOut: 'する', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.VS, reason: 'causative' },
  { kanaIn: 'きません', kanaOut: 'くる', rulesIn: 0, rulesOut: JA_RULE.VK, reason: 'polite negative' },
  { kanaIn: 'きました', kanaOut: 'くる', rulesIn: 0, rulesOut: JA_RULE.VK, reason: 'polite past' },
  { kanaIn: 'きます', kanaOut: 'くる', rulesIn: 0, rulesOut: JA_RULE.VK, reason: 'polite' },
  { kanaIn: 'こない', kanaOut: 'くる', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.VK, reason: 'negative' },
  { kanaIn: 'きた', kanaOut: 'くる', rulesIn: 0, rulesOut: JA_RULE.VK, reason: 'past' },
  { kanaIn: 'きて', kanaOut: 'くる', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.VK, reason: '-te' },
  { kanaIn: '来ない', kanaOut: '来る', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.VK, reason: 'negative' },
  { kanaIn: '来た', kanaOut: '来る', rulesIn: 0, rulesOut: JA_RULE.VK, reason: 'past' },
  { kanaIn: '来て', kanaOut: '来る', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.VK, reason: '-te' },
  { kanaIn: '来ます', kanaOut: '来る', rulesIn: 0, rulesOut: JA_RULE.VK, reason: 'polite' },

  // Progressive / auxiliary -ている / -てる / -てしまう / -ちゃう / -てみる
  { kanaIn: 'ている', kanaOut: 'て', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.IRU, reason: '-te iru' },
  { kanaIn: 'てる', kanaOut: 'て', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.IRU, reason: '-te iru (colloquial)' },
  { kanaIn: 'でいる', kanaOut: 'で', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.IRU, reason: '-te iru' },
  { kanaIn: 'でる', kanaOut: 'で', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.IRU, reason: '-te iru (colloquial)' },
  { kanaIn: 'てしまう', kanaOut: 'て', rulesIn: JA_RULE.V5, rulesOut: JA_RULE.IRU, reason: '-te shimau' },
  { kanaIn: 'でしまう', kanaOut: 'で', rulesIn: JA_RULE.V5, rulesOut: JA_RULE.IRU, reason: '-te shimau' },
  { kanaIn: 'ちゃう', kanaOut: 'て', rulesIn: JA_RULE.V5, rulesOut: JA_RULE.IRU, reason: '-te shimau (colloquial)' },
  { kanaIn: 'じゃう', kanaOut: 'で', rulesIn: JA_RULE.V5, rulesOut: JA_RULE.IRU, reason: '-te shimau (colloquial)' },
  { kanaIn: 'てみる', kanaOut: 'て', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.IRU, reason: '-te miru' },
  { kanaIn: 'でみる', kanaOut: 'で', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.IRU, reason: '-te miru' },
  { kanaIn: 'ておく', kanaOut: 'て', rulesIn: JA_RULE.V5, rulesOut: JA_RULE.IRU, reason: '-te oku' },
  { kanaIn: 'でおく', kanaOut: 'で', rulesIn: JA_RULE.V5, rulesOut: JA_RULE.IRU, reason: '-te oku' },

  // Passive & Causative & Causative-Passive
  { kanaIn: 'させられる', kanaOut: 'る', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V1, reason: 'causative-passive' },
  { kanaIn: 'られる', kanaOut: 'る', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V1, reason: 'passive / potential' },
  { kanaIn: 'させる', kanaOut: 'る', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V1, reason: 'causative' },
  // Godan passive/causative (あ-row + れる / せる / される)
  { kanaIn: 'われる', kanaOut: 'う', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'passive' },
  { kanaIn: 'かれる', kanaOut: 'く', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'passive' },
  { kanaIn: 'がれる', kanaOut: 'ぐ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'passive' },
  { kanaIn: 'される', kanaOut: 'す', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'passive' },
  { kanaIn: 'たれる', kanaOut: 'つ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'passive' },
  { kanaIn: 'なれる', kanaOut: 'ぬ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'passive' },
  { kanaIn: 'ばれる', kanaOut: 'ぶ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'passive' },
  { kanaIn: 'まれる', kanaOut: 'む', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'passive' },
  { kanaIn: 'られる', kanaOut: 'る', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'passive' },
  { kanaIn: 'わせる', kanaOut: 'う', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative' },
  { kanaIn: 'かせる', kanaOut: 'く', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative' },
  { kanaIn: 'がせる', kanaOut: 'ぐ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative' },
  { kanaIn: 'させる', kanaOut: 'す', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative' },
  { kanaIn: 'たせる', kanaOut: 'つ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative' },
  { kanaIn: 'なせる', kanaOut: 'ぬ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative' },
  { kanaIn: 'ばせる', kanaOut: 'ぶ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative' },
  { kanaIn: 'ませる', kanaOut: 'む', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative' },
  { kanaIn: 'らせる', kanaOut: 'る', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative' },
  // Godan causative-passive short form (あ-row + される)
  { kanaIn: 'わされる', kanaOut: 'う', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative-passive' },
  { kanaIn: 'かされる', kanaOut: 'く', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative-passive' },
  { kanaIn: 'がされる', kanaOut: 'ぐ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative-passive' },
  { kanaIn: 'たされる', kanaOut: 'つ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative-passive' },
  { kanaIn: 'なされる', kanaOut: 'ぬ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative-passive' },
  { kanaIn: 'ばされる', kanaOut: 'ぶ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative-passive' },
  { kanaIn: 'まされる', kanaOut: 'む', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative-passive' },
  { kanaIn: 'らされる', kanaOut: 'る', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'causative-passive' },

  // Negative (-ない, -ず, -ん) -> produces ADJ_I so -なかった / -なければ chain cleanly!
  { kanaIn: 'ない', kanaOut: 'る', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V1, reason: 'negative' },
  { kanaIn: 'わない', kanaOut: 'う', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: 'negative' },
  { kanaIn: 'かない', kanaOut: 'く', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: 'negative' },
  { kanaIn: 'がない', kanaOut: 'ぐ', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: 'negative' },
  { kanaIn: 'さない', kanaOut: 'す', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: 'negative' },
  { kanaIn: 'たない', kanaOut: 'つ', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: 'negative' },
  { kanaIn: 'なない', kanaOut: 'ぬ', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: 'negative' },
  { kanaIn: 'ばない', kanaOut: 'ぶ', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: 'negative' },
  { kanaIn: 'まない', kanaOut: 'む', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: 'negative' },
  { kanaIn: 'らない', kanaOut: 'る', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: 'negative' },
  { kanaIn: 'ず', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V1, reason: 'negative (literary)' },

  // Desiderative (-たい -> ADJ_I)
  { kanaIn: 'たい', kanaOut: 'る', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V1, reason: '-tai (want to)' },
  { kanaIn: 'いたい', kanaOut: 'う', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: '-tai (want to)' },
  { kanaIn: 'きたい', kanaOut: 'く', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: '-tai (want to)' },
  { kanaIn: 'ぎたい', kanaOut: 'ぐ', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: '-tai (want to)' },
  { kanaIn: 'したい', kanaOut: 'す', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: '-tai (want to)' },
  { kanaIn: 'ちたい', kanaOut: 'つ', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: '-tai (want to)' },
  { kanaIn: 'にたい', kanaOut: 'ぬ', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: '-tai (want to)' },
  { kanaIn: 'びたい', kanaOut: 'ぶ', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: '-tai (want to)' },
  { kanaIn: 'みたい', kanaOut: 'む', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: '-tai (want to)' },
  { kanaIn: 'りたい', kanaOut: 'る', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.V5, reason: '-tai (want to)' },

  // i-adjective conjugations (including chained -ない -> -なかった / -くない / -ければ / -く / -さ)
  { kanaIn: 'かった', kanaOut: 'い', rulesIn: 0, rulesOut: JA_RULE.ADJ_I, reason: 'past' },
  { kanaIn: 'くない', kanaOut: 'い', rulesIn: JA_RULE.ADJ_I, rulesOut: JA_RULE.ADJ_I, reason: 'negative' },
  { kanaIn: 'ければ', kanaOut: 'い', rulesIn: 0, rulesOut: JA_RULE.ADJ_I, reason: 'conditional (-ba)' },
  { kanaIn: 'かったら', kanaOut: 'い', rulesIn: 0, rulesOut: JA_RULE.ADJ_I, reason: 'conditional (-tara)' },
  { kanaIn: 'くて', kanaOut: 'い', rulesIn: 0, rulesOut: JA_RULE.ADJ_I, reason: '-te' },
  { kanaIn: 'く', kanaOut: 'い', rulesIn: 0, rulesOut: JA_RULE.ADJ_I, reason: 'adverbial' },
  { kanaIn: 'すぎる', kanaOut: 'い', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.ADJ_I, reason: '-sugiru (too much)' },

  // Past (-た / -だ) & Te-form (-て / -で)
  { kanaIn: 'た', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V1, reason: 'past' },
  { kanaIn: 'て', kanaOut: 'る', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.V1, reason: '-te' },
  { kanaIn: 'たら', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V1, reason: 'conditional (-tara)' },
  // Godan past / te sound changes (音便)
  { kanaIn: 'った', kanaOut: 'う', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'past' },
  { kanaIn: 'った', kanaOut: 'つ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'past' },
  { kanaIn: 'った', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'past' },
  { kanaIn: 'った', kanaOut: 'く', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'past (行く)' },
  { kanaIn: 'って', kanaOut: 'う', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.V5, reason: '-te' },
  { kanaIn: 'って', kanaOut: 'つ', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.V5, reason: '-te' },
  { kanaIn: 'って', kanaOut: 'る', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.V5, reason: '-te' },
  { kanaIn: 'って', kanaOut: 'く', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.V5, reason: '-te (行く)' },
  { kanaIn: 'いた', kanaOut: 'く', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'past' },
  { kanaIn: 'いて', kanaOut: 'く', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.V5, reason: '-te' },
  { kanaIn: 'いだ', kanaOut: 'ぐ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'past' },
  { kanaIn: 'いで', kanaOut: 'ぐ', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.V5, reason: '-te' },
  { kanaIn: 'した', kanaOut: 'す', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'past' },
  { kanaIn: 'して', kanaOut: 'す', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.V5, reason: '-te' },
  { kanaIn: 'んだ', kanaOut: 'ぬ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'past' },
  { kanaIn: 'んだ', kanaOut: 'ぶ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'past' },
  { kanaIn: 'んだ', kanaOut: 'む', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'past' },
  { kanaIn: 'んで', kanaOut: 'ぬ', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.V5, reason: '-te' },
  { kanaIn: 'んで', kanaOut: 'ぶ', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.V5, reason: '-te' },
  { kanaIn: 'んで', kanaOut: 'む', rulesIn: JA_RULE.IRU, rulesOut: JA_RULE.V5, reason: '-te' },

  // Potential (Godan え-row + る -> V1)
  { kanaIn: 'える', kanaOut: 'う', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'potential' },
  { kanaIn: 'ける', kanaOut: 'く', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'potential' },
  { kanaIn: 'げる', kanaOut: 'ぐ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'potential' },
  { kanaIn: 'せる', kanaOut: 'す', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'potential' },
  { kanaIn: 'てる', kanaOut: 'つ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'potential' },
  { kanaIn: 'ねる', kanaOut: 'ぬ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'potential' },
  { kanaIn: 'べる', kanaOut: 'ぶ', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'potential' },
  { kanaIn: 'める', kanaOut: 'む', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'potential' },
  { kanaIn: 'れる', kanaOut: 'る', rulesIn: JA_RULE.V1, rulesOut: JA_RULE.V5, reason: 'potential' },

  // Conditional (-ば) & Volitional (-よう / -おう) & Imperative
  { kanaIn: 'れば', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V1 | JA_RULE.V5, reason: 'conditional (-ba)' },
  { kanaIn: 'えば', kanaOut: 'う', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'conditional (-ba)' },
  { kanaIn: 'けば', kanaOut: 'く', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'conditional (-ba)' },
  { kanaIn: 'げば', kanaOut: 'ぐ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'conditional (-ba)' },
  { kanaIn: 'せば', kanaOut: 'す', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'conditional (-ba)' },
  { kanaIn: 'てば', kanaOut: 'つ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'conditional (-ba)' },
  { kanaIn: 'ねば', kanaOut: 'ぬ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'conditional (-ba)' },
  { kanaIn: 'べば', kanaOut: 'ぶ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'conditional (-ba)' },
  { kanaIn: 'めば', kanaOut: 'む', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'conditional (-ba)' },
  { kanaIn: 'よう', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V1, reason: 'volitional' },
  { kanaIn: 'おう', kanaOut: 'う', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'volitional' },
  { kanaIn: 'こう', kanaOut: 'く', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'volitional' },
  { kanaIn: 'ごう', kanaOut: 'ぐ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'volitional' },
  { kanaIn: 'そう', kanaOut: 'す', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'volitional' },
  { kanaIn: 'とう', kanaOut: 'つ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'volitional' },
  { kanaIn: 'のう', kanaOut: 'ぬ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'volitional' },
  { kanaIn: 'ぼう', kanaOut: 'ぶ', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'volitional' },
  { kanaIn: 'もう', kanaOut: 'む', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'volitional' },
  { kanaIn: 'ろう', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V5, reason: 'volitional' },
  { kanaIn: 'ろ', kanaOut: 'る', rulesIn: 0, rulesOut: JA_RULE.V1, reason: 'imperative' },
];

function buildGodanMasuRules(): DeinflectRule[] {
  const pairs: Array<[string, string]> = [
    ['い', 'う'],
    ['き', 'く'],
    ['ぎ', 'ぐ'],
    ['し', 'す'],
    ['ち', 'つ'],
    ['に', 'ぬ'],
    ['び', 'ぶ'],
    ['み', 'む'],
    ['り', 'る'],
  ];
  const suffixes: Array<[string, string]> = [
    ['ませんでした', 'polite negative past'],
    ['ません', 'polite negative'],
    ['ました', 'polite past'],
    ['ます', 'polite'],
    ['ましょう', 'polite volitional'],
  ];
  const rules: DeinflectRule[] = [];
  for (const [iKana, uKana] of pairs) {
    for (const [suf, reason] of suffixes) {
      rules.push({
        kanaIn: iKana + suf,
        kanaOut: uKana,
        rulesIn: 0,
        rulesOut: JA_RULE.V5,
        reason,
      });
    }
  }
  return rules;
}

export interface JaDeinflectCandidate extends InflectionInfo {
  rulesMask: number;
}

/**
 * Recursively deinflects a Japanese surface term (up to depth 8) using Yomitan-style rules.
 * Returns candidates ordered by derivation depth (shallowest / exact first).
 */
export function deinflectJa(surface: string, maxDepth = 8): JaDeinflectCandidate[] {
  const clean = surface.trim();
  if (!clean) return [];

  interface QueueItem {
    term: string;
    rules: number;
    reasons: string[];
    depth: number;
  }

  const results: JaDeinflectCandidate[] = [];
  const queue: QueueItem[] = [{ term: clean, rules: 0, reasons: [], depth: 0 }];
  const visited = new Set<string>([`${clean}|0`]);

  while (queue.length > 0) {
    const current = queue.shift()!;

    if (current.depth > 0) {
      results.push({
        surface: clean,
        lemma: current.term,
        tags: [...current.reasons].reverse(),
        rulesMask: current.rules,
      });
    }

    if (current.depth >= maxDepth) continue;

    for (const rule of DEINFLECT_RULES) {
      if (current.rules !== 0 && (current.rules & rule.rulesIn) === 0) {
        continue;
      }
      if (
        !current.term.endsWith(rule.kanaIn) ||
        current.term.length <= rule.kanaIn.length
      ) {
        continue;
      }
      const nextTerm =
        current.term.slice(0, current.term.length - rule.kanaIn.length) + rule.kanaOut;
      if (nextTerm.length === 0) continue;

      const visitKey = `${nextTerm}|${rule.rulesOut}`;
      if (visited.has(visitKey)) continue;
      visited.add(visitKey);

      queue.push({
        term: nextTerm,
        rules: rule.rulesOut,
        reasons: [...current.reasons, rule.reason],
        depth: current.depth + 1,
      });
    }
  }

  // Deduplicate by lemma keeping the first (most direct) explanation
  const deduped: JaDeinflectCandidate[] = [];
  const seenLemmas = new Set<string>([clean]);
  for (const item of results) {
    if (seenLemmas.has(item.lemma)) continue;
    seenLemmas.add(item.lemma);
    deduped.push(item);
  }
  return deduped;
}

export function katakanaToHiragana(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= 0x30a1 && code <= 0x30f6) {
      out += String.fromCharCode(code - 0x60);
    } else {
      out += ch;
    }
  }
  return out;
}

export function hiraganaToKatakana(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= 0x3041 && code <= 0x3096) {
      out += String.fromCharCode(code + 0x60);
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Parses Jotoba furigana syntax like `[走|はし]る` or `[天気|てん|き]です` into safe FuriganaSegments.
 */
export function parseJotobaFurigana(input: string): FuriganaSegment[] {
  const segments: FuriganaSegment[] = [];
  const regex = /\[([^\]]+)\]/g;
  let lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ base: input.slice(lastIndex, match.index) });
    }
    const inner = match[1]!;
    const parts = inner.split('|');
    if (parts.length >= 2) {
      const kanji = parts[0]!;
      const readings = parts.slice(1);
      if (readings.length === kanji.length) {
        for (let i = 0; i < kanji.length; i++) {
          segments.push({ base: kanji[i]!, ruby: readings[i] });
        }
      } else {
        segments.push({ base: kanji, ruby: readings.join('') });
      }
    } else {
      segments.push({ base: inner });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ base: input.slice(lastIndex) });
  }
  return segments;
}
