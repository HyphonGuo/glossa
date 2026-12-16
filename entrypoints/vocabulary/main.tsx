import {
  BookOpen,
  Download,
  Search,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/ui/styles/extension-pages.css';
import { sendRpc } from '../../src/core/messaging';
import type { ConcreteLang, VocabularyItem } from '../../src/core/models';
import { DEFAULT_USER_SETTINGS, type UserSettings } from '../../src/core/settings';
import { useResolvedDarkMode } from '../../src/ui/lib/theme';
import { Badge } from '../../src/ui/primitives/Badge';
import { Button } from '../../src/ui/primitives/Button';
import { Card } from '../../src/ui/primitives/Card';
import { Input } from '../../src/ui/primitives/Input';
import { GlSelect, type SelectOption } from '../../src/ui/primitives/Select';

const LANG_FILTER_OPTIONS: Array<SelectOption<'all' | ConcreteLang>> = [
  { value: 'all', label: 'All Languages' },
  { value: 'en', label: 'English' },
  { value: 'zh-Hans', label: '简体中文' },
  { value: 'zh-Hant', label: '繁體中文' },
  { value: 'ja', label: '日本語' },
];

function triggerDownload(filename: string, mimeType: string, content: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function VocabularyPage() {
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [items, setItems] = useState<VocabularyItem[]>([]);
  const [search, setSearch] = useState('');
  const [langFilter, setLangFilter] = useState<'all' | ConcreteLang>('all');
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useResolvedDarkMode(settings.theme, true);

  const refresh = async () => {
    const [s, v] = await Promise.all([
      sendRpc({ type: 'GET_SETTINGS' }),
      sendRpc({ type: 'VOCAB_LIST' }),
    ]);
    setSettings(s);
    setItems(v);
  };

  useEffect(() => {
    void refresh();
  }, []);

  const filtered = items.filter((item) => {
    if (langFilter !== 'all' && item.sourceLang !== langFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        item.term.toLowerCase().includes(q) ||
        (item.reading?.toLowerCase().includes(q) ?? false) ||
        item.tags.some((t) => t.includes(q)) ||
        item.savedSenses.some((s) => s.glosses.some((g) => g.toLowerCase().includes(q)))
      );
    }
    return true;
  });

  const handleExport = async (format: 'json' | 'csv' | 'anki') => {
    const res = await sendRpc({ type: 'VOCAB_EXPORT', format });
    triggerDownload(res.filename, res.mimeType, res.content);
  };

  const handleImportJson = async (evt: ChangeEvent<HTMLInputElement>) => {
    const file = evt.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await sendRpc({ type: 'VOCAB_IMPORT_JSON', content: text });
      setImportMsg(`Imported ${res.imported} word(s) (${res.skipped} skipped).`);
      await refresh();
    } catch (err) {
      setImportMsg(err instanceof Error ? err.message : 'Invalid JSON file');
    } finally {
      evt.target.value = '';
    }
  };

  return (
    <div
      className="mx-auto min-h-screen max-w-4xl space-y-6 px-6 py-8"
      data-tone-palette={settings.tonePalette}
    >
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 pb-2">
        <div className="flex items-center gap-3.5">
          <span
            style={{ backgroundImage: 'var(--gl-grad-primary)' }}
            className="flex h-11 w-11 items-center justify-center rounded-2xl text-white shadow-[var(--gl-shadow-primary)]"
          >
            <BookOpen className="h-5 w-5" />
          </span>
          <div>
            <h1 className="m-0 text-xl font-bold tracking-tight text-[var(--gl-fg)]">Vocabulary</h1>
            <p className="m-0 text-xs text-[var(--gl-fg-muted)]">
              {items.length} saved dictionary {items.length === 1 ? 'word' : 'words'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void handleExport('json')}>
            <Download className="h-3.5 w-3.5" />
            JSON
          </Button>
          <Button variant="outline" size="sm" onClick={() => void handleExport('csv')}>
            <Download className="h-3.5 w-3.5" />
            CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => void handleExport('anki')}>
            <Download className="h-3.5 w-3.5" />
            Anki TSV
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            onChange={handleImportJson}
            className="hidden"
          />
          <Button variant="soft" size="sm" onClick={() => fileInputRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" />
            Import
          </Button>
          <Button variant="primary" size="sm" onClick={() => void sendRpc({ type: 'OPEN_SETTINGS' })}>
            <Settings className="h-3.5 w-3.5" />
            Settings
          </Button>
        </div>
      </header>

      {importMsg && (
        <div className="rounded-xl bg-[var(--gl-primary-soft)] px-4 py-2.5 text-xs font-medium text-[var(--gl-primary)]">
          {importMsg}
        </div>
      )}

      {/* Search & Filter */}
      <Card className="flex flex-wrap items-center gap-2.5 p-2.5">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--gl-fg-muted)]" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search saved words, readings, definitions, tags…"
            className="h-10 rounded-xl pl-9"
          />
        </div>
        <GlSelect
          value={langFilter}
          onValueChange={setLangFilter}
          options={LANG_FILTER_OPTIONS}
          size="md"
          ariaLabel="Filter by language"
          className="h-10 w-[168px] rounded-xl"
        />
      </Card>

      {/* Saved Words Card */}
      <Card className="overflow-hidden">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--gl-primary-soft)] text-[var(--gl-primary)]">
              <BookOpen className="h-5 w-5" />
            </div>
            <p className="m-0 text-sm font-semibold text-[var(--gl-fg)]">No saved words yet</p>
            <p className="m-0 max-w-sm text-xs text-[var(--gl-fg-muted)]">
              Look up a word in dictionary mode and press <strong className="text-[var(--gl-fg-secondary)]">S</strong> or click the star icon to save it here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--gl-border)]">
            {filtered.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-4 p-4 transition-colors hover:bg-[var(--gl-surface-subtle)]"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-[var(--gl-fg)]">{item.term}</span>
                    {item.reading && (
                      <span className="font-mono text-xs text-[var(--gl-fg-muted)]">
                        {item.reading}
                      </span>
                    )}
                    <Badge variant="neutral" className="uppercase">
                      {item.sourceLang} → {item.targetLang}
                    </Badge>
                  </div>

                  <div className="space-y-1.5 text-xs">
                    {item.savedSenses.map((sense) => (
                      <div key={sense.id} className="leading-relaxed text-[var(--gl-fg-secondary)]">
                        <Badge variant="azure" className="mr-2 uppercase">
                          {sense.partOfSpeech}
                        </Badge>
                        <span className="text-[var(--gl-fg)]">{sense.glosses.join('; ')}</span>
                      </div>
                    ))}
                  </div>

                  {item.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {item.tags.map((tag) => (
                        <Badge key={tag} variant="neutral">
                          #{tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>

                <Button
                  variant="danger"
                  size="icon-sm"
                  title="Remove word"
                  aria-label={`Remove ${item.term}`}
                  onClick={async () => {
                    await sendRpc({ type: 'VOCAB_DELETE', id: item.id });
                    await refresh();
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

createRoot(document.getElementById('app')!).render(<VocabularyPage />);
