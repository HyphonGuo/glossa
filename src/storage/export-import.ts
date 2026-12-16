import type { ConcreteLang, VocabularyItem } from '../core/models';

export interface GlossaExportEnvelope {
  schemaVersion: 1;
  exportedAt: string;
  items: VocabularyItem[];
}

export function exportVocabularyJson(items: VocabularyItem[]): {
  filename: string;
  mimeType: string;
  content: string;
} {
  const active = items.filter((i) => i.deletedAt === null);
  const envelope: GlossaExportEnvelope = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    items: active,
  };
  return {
    filename: `glossa-vocabulary-${dateStamp()}.json`,
    mimeType: 'application/json;charset=utf-8',
    content: JSON.stringify(envelope, null, 2),
  };
}

function escapeCsvCell(value: string | undefined): string {
  const s = (value ?? '').replace(/\r\n/g, '\n');
  if (/[",\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function primaryDefinition(item: VocabularyItem): string {
  const defs = item.savedSenses
    .flatMap((s) => s.glosses.map((g) => (s.partOfSpeech ? `[${s.partOfSpeech}] ${g}` : g)))
    .slice(0, 4);
  return defs.join('; ');
}

export function exportVocabularyCsv(items: VocabularyItem[]): {
  filename: string;
  mimeType: string;
  content: string;
} {
  const active = items.filter((i) => i.deletedAt === null);
  const header = [
    'term',
    'reading',
    'source_lang',
    'target_lang',
    'definition',
    'tags',
    'created_at',
  ];

  const rows = active.map((i) =>
    [
      i.term,
      i.reading ?? '',
      i.sourceLang,
      i.targetLang,
      primaryDefinition(i),
      i.tags.join(' '),
      new Date(i.createdAt).toISOString(),
    ]
      .map(escapeCsvCell)
      .join(','),
  );

  // UTF-8 BOM for clean Excel CJK opening
  return {
    filename: `glossa-vocabulary-${dateStamp()}.csv`,
    mimeType: 'text/csv;charset=utf-8',
    content: `\uFEFF${header.join(',')}\n${rows.join('\n')}\n`,
  };
}

function escapeTsvCell(value: string | undefined): string {
  return (value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
}

export function exportVocabularyAnkiTsv(items: VocabularyItem[]): {
  filename: string;
  mimeType: string;
  content: string;
} {
  const active = items.filter((i) => i.deletedAt === null);
  const directives = ['#separator:tab', '#html:false', '#tags column:5'];

  const rows = active.map((i) => {
    const ankiTags = Array.from(
      new Set([
        'glossa',
        i.sourceLang,
        ...i.tags.map((t) => t.replace(/\s+/g, '_')),
      ]),
    ).join(' ');

    return [
      i.term,
      i.reading ?? '',
      primaryDefinition(i),
      i.sourceLang,
      ankiTags,
    ]
      .map(escapeTsvCell)
      .join('\t');
  });

  return {
    filename: `glossa-anki-${dateStamp()}.tsv`,
    mimeType: 'text/tab-separated-values;charset=utf-8',
    content: `${directives.join('\n')}\n${rows.join('\n')}\n`,
  };
}

const VALID_LANGS = new Set<ConcreteLang>(['en', 'zh-Hans', 'zh-Hant', 'ja']);

export function parseVocabularyImportJson(rawContent: string): {
  validItems: Array<
    Partial<VocabularyItem> & {
      term: string;
      sourceLang: ConcreteLang;
      targetLang: ConcreteLang;
      savedSenses: VocabularyItem['savedSenses'];
    }
  >;
  skipped: number;
} {
  const parsed = JSON.parse(rawContent) as Partial<GlossaExportEnvelope> | VocabularyItem[];
  const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed.items) ? parsed.items : [];

  const validItems: Array<
    Partial<VocabularyItem> & {
      term: string;
      sourceLang: ConcreteLang;
      targetLang: ConcreteLang;
      savedSenses: VocabularyItem['savedSenses'];
    }
  > = [];
  let skipped = 0;

  for (const row of rawList) {
    if (!row || typeof row !== 'object') {
      skipped++;
      continue;
    }
    const term = typeof row.term === 'string' ? row.term.trim() : '';
    const sourceLang = VALID_LANGS.has(row.sourceLang as ConcreteLang)
      ? (row.sourceLang as ConcreteLang)
      : null;
    const targetLang = VALID_LANGS.has(row.targetLang as ConcreteLang)
      ? (row.targetLang as ConcreteLang)
      : 'zh-Hans';
    const savedSenses = Array.isArray(row.savedSenses)
      ? row.savedSenses.filter(
          (s) => s && typeof s === 'object' && Array.isArray(s.glosses) && s.glosses.length > 0,
        )
      : [];

    if (!term || !sourceLang || savedSenses.length === 0) {
      skipped++;
      continue;
    }

    validItems.push({
      id: typeof row.id === 'string' ? row.id : undefined,
      term,
      sourceLang,
      targetLang,
      reading: typeof row.reading === 'string' ? row.reading : undefined,
      savedSenses,
      tags: Array.isArray(row.tags) ? row.tags.filter((t): t is string => typeof t === 'string') : [],
      createdAt: typeof row.createdAt === 'number' ? row.createdAt : undefined,
    });
  }

  return { validItems, skipped };
}

function dateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}
