import type { InflectionInfo } from '../core/models';

const IRREGULAR_EN_FORMS: Record<string, Array<{ lemma: string; tag: string }>> = {
  am: [{ lemma: 'be', tag: '1st person singular present' }],
  is: [{ lemma: 'be', tag: '3rd person singular present' }],
  are: [{ lemma: 'be', tag: 'present plural' }],
  was: [{ lemma: 'be', tag: 'past' }],
  were: [{ lemma: 'be', tag: 'past plural' }],
  been: [{ lemma: 'be', tag: 'past participle' }],
  being: [{ lemma: 'be', tag: 'present participle' }],
  has: [{ lemma: 'have', tag: '3rd person singular' }],
  had: [{ lemma: 'have', tag: 'past / past participle' }],
  having: [{ lemma: 'have', tag: 'present participle' }],
  does: [{ lemma: 'do', tag: '3rd person singular' }],
  did: [{ lemma: 'do', tag: 'past' }],
  done: [{ lemma: 'do', tag: 'past participle' }],
  went: [{ lemma: 'go', tag: 'past' }],
  gone: [{ lemma: 'go', tag: 'past participle' }],
  goes: [{ lemma: 'go', tag: '3rd person singular' }],
  ran: [{ lemma: 'run', tag: 'past' }],
  running: [{ lemma: 'run', tag: 'present participle' }],
  ate: [{ lemma: 'eat', tag: 'past' }],
  eaten: [{ lemma: 'eat', tag: 'past participle' }],
  saw: [{ lemma: 'see', tag: 'past' }],
  seen: [{ lemma: 'see', tag: 'past participle' }],
  took: [{ lemma: 'take', tag: 'past' }],
  taken: [{ lemma: 'take', tag: 'past participle' }],
  gave: [{ lemma: 'give', tag: 'past' }],
  given: [{ lemma: 'give', tag: 'past participle' }],
  came: [{ lemma: 'come', tag: 'past' }],
  became: [{ lemma: 'become', tag: 'past' }],
  began: [{ lemma: 'begin', tag: 'past' }],
  begun: [{ lemma: 'begin', tag: 'past participle' }],
  broke: [{ lemma: 'break', tag: 'past' }],
  broken: [{ lemma: 'break', tag: 'past participle' }],
  brought: [{ lemma: 'bring', tag: 'past / past participle' }],
  built: [{ lemma: 'build', tag: 'past / past participle' }],
  bought: [{ lemma: 'buy', tag: 'past / past participle' }],
  caught: [{ lemma: 'catch', tag: 'past / past participle' }],
  chose: [{ lemma: 'choose', tag: 'past' }],
  chosen: [{ lemma: 'choose', tag: 'past participle' }],
  drank: [{ lemma: 'drink', tag: 'past' }],
  drunk: [{ lemma: 'drink', tag: 'past participle' }],
  drove: [{ lemma: 'drive', tag: 'past' }],
  driven: [{ lemma: 'drive', tag: 'past participle' }],
  fell: [{ lemma: 'fall', tag: 'past' }],
  fallen: [{ lemma: 'fall', tag: 'past participle' }],
  felt: [{ lemma: 'feel', tag: 'past / past participle' }],
  fought: [{ lemma: 'fight', tag: 'past / past participle' }],
  found: [{ lemma: 'find', tag: 'past / past participle' }],
  flew: [{ lemma: 'fly', tag: 'past' }],
  flown: [{ lemma: 'fly', tag: 'past participle' }],
  forgot: [{ lemma: 'forget', tag: 'past' }],
  forgotten: [{ lemma: 'forget', tag: 'past participle' }],
  forgave: [{ lemma: 'forgive', tag: 'past' }],
  forgiven: [{ lemma: 'forgive', tag: 'past participle' }],
  froze: [{ lemma: 'freeze', tag: 'past' }],
  frozen: [{ lemma: 'freeze', tag: 'past participle' }],
  got: [{ lemma: 'get', tag: 'past' }],
  gotten: [{ lemma: 'get', tag: 'past participle' }],
  grew: [{ lemma: 'grow', tag: 'past' }],
  grown: [{ lemma: 'grow', tag: 'past participle' }],
  heard: [{ lemma: 'hear', tag: 'past / past participle' }],
  held: [{ lemma: 'hold', tag: 'past / past participle' }],
  kept: [{ lemma: 'keep', tag: 'past / past participle' }],
  knew: [{ lemma: 'know', tag: 'past' }],
  known: [{ lemma: 'know', tag: 'past participle' }],
  laid: [{ lemma: 'lay', tag: 'past / past participle' }],
  led: [{ lemma: 'lead', tag: 'past / past participle' }],
  left: [{ lemma: 'leave', tag: 'past / past participle' }],
  lent: [{ lemma: 'lend', tag: 'past / past participle' }],
  lost: [{ lemma: 'lose', tag: 'past / past participle' }],
  made: [{ lemma: 'make', tag: 'past / past participle' }],
  meant: [{ lemma: 'mean', tag: 'past / past participle' }],
  met: [{ lemma: 'meet', tag: 'past / past participle' }],
  paid: [{ lemma: 'pay', tag: 'past / past participle' }],
  rode: [{ lemma: 'ride', tag: 'past' }],
  ridden: [{ lemma: 'ride', tag: 'past participle' }],
  rang: [{ lemma: 'ring', tag: 'past' }],
  rung: [{ lemma: 'ring', tag: 'past participle' }],
  rose: [{ lemma: 'rise', tag: 'past' }],
  risen: [{ lemma: 'rise', tag: 'past participle' }],
  said: [{ lemma: 'say', tag: 'past / past participle' }],
  sold: [{ lemma: 'sell', tag: 'past / past participle' }],
  sent: [{ lemma: 'send', tag: 'past / past participle' }],
  shook: [{ lemma: 'shake', tag: 'past' }],
  shaken: [{ lemma: 'shake', tag: 'past participle' }],
  sang: [{ lemma: 'sing', tag: 'past' }],
  sung: [{ lemma: 'sing', tag: 'past participle' }],
  sank: [{ lemma: 'sink', tag: 'past' }],
  sunk: [{ lemma: 'sink', tag: 'past participle' }],
  sat: [{ lemma: 'sit', tag: 'past / past participle' }],
  slept: [{ lemma: 'sleep', tag: 'past / past participle' }],
  spoke: [{ lemma: 'speak', tag: 'past' }],
  spoken: [{ lemma: 'speak', tag: 'past participle' }],
  spent: [{ lemma: 'spend', tag: 'past / past participle' }],
  stood: [{ lemma: 'stand', tag: 'past / past participle' }],
  stole: [{ lemma: 'steal', tag: 'past' }],
  stolen: [{ lemma: 'steal', tag: 'past participle' }],
  swam: [{ lemma: 'swim', tag: 'past' }],
  swum: [{ lemma: 'swim', tag: 'past participle' }],
  taught: [{ lemma: 'teach', tag: 'past / past participle' }],
  tore: [{ lemma: 'tear', tag: 'past' }],
  torn: [{ lemma: 'tear', tag: 'past participle' }],
  told: [{ lemma: 'tell', tag: 'past / past participle' }],
  thought: [{ lemma: 'think', tag: 'past / past participle' }],
  threw: [{ lemma: 'throw', tag: 'past' }],
  thrown: [{ lemma: 'throw', tag: 'past participle' }],
  understood: [{ lemma: 'understand', tag: 'past / past participle' }],
  woke: [{ lemma: 'wake', tag: 'past' }],
  woken: [{ lemma: 'wake', tag: 'past participle' }],
  wore: [{ lemma: 'wear', tag: 'past' }],
  worn: [{ lemma: 'wear', tag: 'past participle' }],
  won: [{ lemma: 'win', tag: 'past / past participle' }],
  wrote: [{ lemma: 'write', tag: 'past' }],
  written: [{ lemma: 'write', tag: 'past participle' }],
  // Irregular plurals
  children: [{ lemma: 'child', tag: 'plural' }],
  men: [{ lemma: 'man', tag: 'plural' }],
  women: [{ lemma: 'woman', tag: 'plural' }],
  people: [{ lemma: 'person', tag: 'plural' }],
  mice: [{ lemma: 'mouse', tag: 'plural' }],
  feet: [{ lemma: 'foot', tag: 'plural' }],
  teeth: [{ lemma: 'tooth', tag: 'plural' }],
  geese: [{ lemma: 'goose', tag: 'plural' }],
  oxen: [{ lemma: 'ox', tag: 'plural' }],
  phenomena: [{ lemma: 'phenomenon', tag: 'plural' }],
  criteria: [{ lemma: 'criterion', tag: 'plural' }],
  analyses: [{ lemma: 'analysis', tag: 'plural' }],
  crises: [{ lemma: 'crisis', tag: 'plural' }],
  theses: [{ lemma: 'thesis', tag: 'plural' }],
  indices: [{ lemma: 'index', tag: 'plural' }],
  matrices: [{ lemma: 'matrix', tag: 'plural' }],
  // Irregular comparatives & superlatives
  better: [{ lemma: 'good', tag: 'comparative' }, { lemma: 'well', tag: 'comparative' }],
  best: [{ lemma: 'good', tag: 'superlative' }, { lemma: 'well', tag: 'superlative' }],
  worse: [{ lemma: 'bad', tag: 'comparative' }],
  worst: [{ lemma: 'bad', tag: 'superlative' }],
  farther: [{ lemma: 'far', tag: 'comparative' }],
  farthest: [{ lemma: 'far', tag: 'superlative' }],
  further: [{ lemma: 'far', tag: 'comparative' }],
  furthest: [{ lemma: 'far', tag: 'superlative' }],
  less: [{ lemma: 'little', tag: 'comparative' }],
  least: [{ lemma: 'little', tag: 'superlative' }],
  more: [{ lemma: 'much', tag: 'comparative' }, { lemma: 'many', tag: 'comparative' }],
  most: [{ lemma: 'much', tag: 'superlative' }, { lemma: 'many', tag: 'superlative' }],
};

const ECDICT_EXCHANGE_LABELS: Record<string, string> = {
  p: 'past',
  d: 'past participle',
  i: 'present participle',
  '3': '3rd person singular',
  r: 'comparative',
  t: 'superlative',
  s: 'plural',
  '0': 'lemma',
};

export interface EcdictExchangeInfo {
  lemma?: string;
  tags: string[];
  forms: Array<{ code: string; label: string; form: string }>;
}

/**
 * Parses ECDICT's `exchange` field (e.g. "0:run/1:p" or "p:ran/d:run/i:running/3:runs").
 */
export function parseEcdictExchange(exchange?: string): EcdictExchangeInfo {
  if (!exchange) return { tags: [], forms: [] };
  const parts = exchange.split('/').filter(Boolean);
  let lemma: string | undefined;
  const tags: string[] = [];
  const forms: Array<{ code: string; label: string; form: string }> = [];

  for (const part of parts) {
    const idx = part.indexOf(':');
    if (idx === -1) continue;
    const code = part.slice(0, idx);
    const val = part.slice(idx + 1).trim();
    if (!val) continue;

    if (code === '0') {
      lemma = val;
    } else if (code === '1') {
      for (const ch of val) {
        const label = ECDICT_EXCHANGE_LABELS[ch];
        if (label) tags.push(label);
      }
    } else {
      const label = ECDICT_EXCHANGE_LABELS[code] ?? code;
      forms.push({ code, label, form: val });
    }
  }

  return { lemma, tags, forms };
}

function isDoubleConsonant(word: string): boolean {
  if (word.length < 3) return false;
  const last = word[word.length - 1]!;
  const prev = word[word.length - 2]!;
  return last === prev && /[bcdfghjklmnpqrstvwxz]/.test(last);
}

/**
 * Returns ranked English candidate lemmas for an inflected surface word.
 */
export function deinflectEn(surface: string): InflectionInfo[] {
  const lower = surface.trim().toLowerCase();
  if (!lower || !/^[a-z'-]+$/.test(lower)) return [];

  const seen = new Set<string>([lower]);
  const out: InflectionInfo[] = [];

  const add = (lemma: string, tag: string) => {
    if (!lemma || lemma.length < 2 || seen.has(lemma)) return;
    seen.add(lemma);
    out.push({ surface, lemma, tags: [tag] });
  };

  // 1. Irregular table first
  const irregulars = IRREGULAR_EN_FORMS[lower];
  if (irregulars) {
    for (const entry of irregulars) {
      add(entry.lemma, entry.tag);
    }
  }

  // 2. Regular morphological suffix rules
  if (lower.endsWith('ies') && lower.length > 4) {
    add(lower.slice(0, -3) + 'y', 'plural / 3rd person');
  }
  if (lower.endsWith('ied') && lower.length > 4) {
    add(lower.slice(0, -3) + 'y', 'past / past participle');
  }
  if (lower.endsWith('ier') && lower.length > 4) {
    add(lower.slice(0, -3) + 'y', 'comparative');
  }
  if (lower.endsWith('iest') && lower.length > 5) {
    add(lower.slice(0, -4) + 'y', 'superlative');
  }
  if (lower.endsWith('ves') && lower.length > 4) {
    add(lower.slice(0, -3) + 'f', 'plural');
    add(lower.slice(0, -3) + 'fe', 'plural');
  }
  if (lower.endsWith('ing') && lower.length > 5) {
    const stem = lower.slice(0, -3);
    if (isDoubleConsonant(stem)) {
      add(stem.slice(0, -1), 'present participle');
    }
    add(stem, 'present participle');
    add(stem + 'e', 'present participle');
    if (stem.endsWith('y')) {
      add(stem.slice(0, -1) + 'ie', 'present participle');
    }
  }
  if (lower.endsWith('ed') && lower.length > 4) {
    const stem = lower.slice(0, -2);
    if (isDoubleConsonant(stem)) {
      add(stem.slice(0, -1), 'past / past participle');
    }
    add(stem, 'past / past participle');
    add(stem + 'e', 'past / past participle');
  }
  if (lower.endsWith('es') && lower.length > 4) {
    add(lower.slice(0, -2), 'plural / 3rd person');
    add(lower.slice(0, -1), 'plural / 3rd person');
  }
  if (lower.endsWith('s') && !lower.endsWith('ss') && !lower.endsWith('us') && !lower.endsWith('is') && lower.length > 3) {
    add(lower.slice(0, -1), 'plural / 3rd person');
  }
  if (lower.endsWith('er') && lower.length > 4) {
    const stem = lower.slice(0, -2);
    if (isDoubleConsonant(stem)) {
      add(stem.slice(0, -1), 'comparative');
    }
    add(stem, 'comparative');
    add(stem + 'e', 'comparative');
  }
  if (lower.endsWith('est') && lower.length > 5) {
    const stem = lower.slice(0, -3);
    if (isDoubleConsonant(stem)) {
      add(stem.slice(0, -1), 'superlative');
    }
    add(stem, 'superlative');
    add(stem + 'e', 'superlative');
  }
  if (lower.endsWith('ily') && lower.length > 5) {
    add(lower.slice(0, -3) + 'y', 'adverb');
  } else if (lower.endsWith('ly') && lower.length > 4) {
    add(lower.slice(0, -2), 'adverb');
    add(lower.slice(0, -2) + 'le', 'adverb');
  }

  return out;
}
