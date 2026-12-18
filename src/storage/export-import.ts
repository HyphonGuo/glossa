import type { ConcreteLang, DictionaryEntry, VocabularyItem } from '../core/models';
import { formatPosForSourceLang } from '../linguistics/pos';

export interface GlossaExportEnvelope {
  schemaVersion: 2;
  exportedAt: string;
  items: VocabularyItem[];
}

export interface ResolvedExportEntry {
  reading?: string;
  definition: string;
}

export function formatEntryForExport(entry?: DictionaryEntry): ResolvedExportEntry {
  if (!entry) return { definition: '' };
  const reading = entry.reading || entry.phonetics[0]?.text;
  const defs = entry.senses
    .flatMap((s) => {
      const pos = s.partOfSpeech ? formatPosForSourceLang(s.partOfSpeech, entry.sourceLang) : '';
      return s.glosses.map((g) => (pos ? `[${pos}] ${g}` : g));
    })
    .slice(0, 4);
  return { reading, definition: defs.join('; ') };
}

export function exportVocabularyJson(items: VocabularyItem[]): {
  filename: string;
  mimeType: string;
  content: string;
} {
  const active = items.filter((i) => i.deletedAt === null);
  const envelope: GlossaExportEnvelope = {
    schemaVersion: 2,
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

export function exportVocabularyCsv(
  items: VocabularyItem[],
  targetLang: ConcreteLang,
  resolved: Record<string, ResolvedExportEntry> = {},
): {
  filename: string;
  mimeType: string;
  content: string;
} {
  const active = items.filter((i) => i.deletedAt === null);
  const header = ['term', 'reading', 'source_lang', 'target_lang', 'definition', 'created_at'];

  const rows = active.map((i) => {
    const meta = resolved[i.id];
    return [
      i.term,
      meta?.reading ?? '',
      i.sourceLang,
      targetLang,
      meta?.definition ?? '',
      new Date(i.createdAt).toISOString(),
    ]
      .map(escapeCsvCell)
      .join(',');
  });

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

export function exportVocabularyAnkiTsv(
  items: VocabularyItem[],
  resolved: Record<string, ResolvedExportEntry> = {},
): {
  filename: string;
  mimeType: string;
  content: string;
} {
  const active = items.filter((i) => i.deletedAt === null);
  const directives = ['#separator:tab', '#html:false', '#tags column:5'];

  const rows = active.map((i) => {
    const meta = resolved[i.id];
    const ankiTags = `glossa ${i.sourceLang}`;
    return [
      i.term,
      meta?.reading ?? '',
      meta?.definition ?? '',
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

const VALID_LANGS = new Set<ConcreteLang>(['en', 'zh-Hans', 'ja']);

export function parseVocabularyImportJson(rawContent: string): {
  validItems: Array<{
    term: string;
    sourceLang: ConcreteLang;
    createdAt?: number;
  }>;
  skipped: number;
} {
  const parsed = JSON.parse(rawContent) as Partial<{ items: unknown[] }> | unknown[];
  const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed.items) ? parsed.items : [];

  const validItems: Array<{
    term: string;
    sourceLang: ConcreteLang;
    createdAt?: number;
  }> = [];
  let skipped = 0;

  for (const row of rawList) {
    if (!row || typeof row !== 'object') {
      skipped++;
      continue;
    }
    const obj = row as Record<string, unknown>;
    const term = typeof obj.term === 'string' ? obj.term.trim() : '';
    const sourceLang = VALID_LANGS.has(obj.sourceLang as ConcreteLang)
      ? (obj.sourceLang as ConcreteLang)
      : null;

    if (!term || !sourceLang) {
      skipped++;
      continue;
    }

    validItems.push({
      term,
      sourceLang,
      createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : undefined,
    });
  }

  return { validItems, skipped };
}

function dateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}
