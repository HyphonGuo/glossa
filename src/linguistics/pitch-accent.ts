import type { PitchAccent, PitchAccentPart } from '../core/models';

const SMALL_KANA = new Set([
  'ゃ', 'ゅ', 'ょ', 'ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ',
  'ャ', 'ュ', 'ョ', 'ァ', 'ィ', 'ゥ', 'ェ', 'ォ',
]);

/**
 * Splits a Japanese kana reading into morae (small combining kana attach to preceding mora).
 */
export function splitIntoMorae(reading: string): string[] {
  const morae: string[] = [];
  for (const ch of reading) {
    if (SMALL_KANA.has(ch) && morae.length > 0) {
      morae[morae.length - 1] += ch;
    } else {
      morae.push(ch);
    }
  }
  return morae;
}

/**
 * Converts a Japanese pitch downstep position (`0` = Heiban, `1` = Atamadaka, `n` = Nakadaka/Odaka)
 * into structured `PitchAccentPart[]` for SVG contour rendering.
 */
export function buildPitchAccentFromPosition(reading: string, position: number): PitchAccent {
  const morae = splitIntoMorae(reading);
  const parts: PitchAccentPart[] = morae.map((mora, i) => {
    const idx1 = i + 1;
    let high: boolean;
    if (position === 0) {
      high = idx1 > 1;
    } else if (position === 1) {
      high = idx1 === 1;
    } else {
      high = idx1 >= 2 && idx1 <= position;
    }
    return {
      mora,
      high,
      dropAfter: position > 0 && idx1 === position,
    };
  });
  return { pattern: position, parts };
}
