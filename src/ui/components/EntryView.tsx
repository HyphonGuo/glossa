import { Fragment } from 'react';
import { CornerDownRight } from 'lucide-react';
import type { DictionaryEntry, FuriganaSegment } from '../../core/models';
import { formatPosForSourceLang } from '../../linguistics/pos';
import { Badge } from '../primitives/Badge';
import { Badges, LocalityPill } from './Badges';
import { PhoneticBar } from './PhoneticBar';

interface EntryViewProps {
  entry: DictionaryEntry;
  onPlayAudio: (audioUrl?: string, slow?: boolean) => void;
}

function FuriganaHeadword({
  headword,
  furigana,
}: {
  headword: string;
  furigana?: FuriganaSegment[];
}) {
  if (!furigana || furigana.length === 0) {
    return <span>{headword}</span>;
  }
  return (
    <ruby>
      {furigana.map((seg, i) =>
        seg.ruby ? (
          <Fragment key={i}>
            {seg.base}
            <rt className="text-[10px] font-normal text-[var(--gl-fg-muted)]">{seg.ruby}</rt>
          </Fragment>
        ) : (
          <Fragment key={i}>{seg.base}</Fragment>
        ),
      )}
    </ruby>
  );
}

export function EntryView({ entry, onPlayAudio }: EntryViewProps) {
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="m-0 text-xl font-bold tracking-tight text-[var(--gl-fg)]">
            <FuriganaHeadword headword={entry.headword} furigana={entry.furigana} />
          </h3>
          {entry.variants && entry.variants.length > 0 && (
            <span className="text-xs text-[var(--gl-fg-muted)]">
              ({entry.variants.join(' / ')})
            </span>
          )}
        </div>

        {entry.inflection && (
          <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--gl-primary-soft)] px-2 py-0.5 text-[11px] text-[var(--gl-primary)]">
            <CornerDownRight className="h-3 w-3 shrink-0" />
            <span>
              {entry.inflection.surface} → <strong>{entry.inflection.lemma}</strong>
            </span>
            {entry.inflection.tags.length > 0 && (
              <span className="opacity-80">({entry.inflection.tags.join(' · ')})</span>
            )}
          </div>
        )}

        <PhoneticBar
          headword={entry.headword}
          sourceLang={entry.sourceLang}
          phonetics={entry.phonetics}
          onPlayAudio={onPlayAudio}
        />

        <Badges badges={entry.badges} />

        {entry.inflectionForms && entry.inflectionForms.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[11px] text-[var(--gl-fg-muted)]">
            {entry.inflectionForms.map((f, idx) => (
              <span key={idx} className="inline-flex items-baseline gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wide opacity-75">
                  {f.label}
                </span>
                <span className="font-medium text-[var(--gl-fg-secondary)]">{f.form}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2">
        {entry.senses.map((sense) => (
          <div
            key={sense.id}
            className="rounded-xl bg-[var(--gl-surface-subtle)] p-3"
          >
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              <Badge variant="azure">
                {formatPosForSourceLang(sense.partOfSpeech, entry.sourceLang)}
              </Badge>
              {sense.tags?.map((t, i) => (
                <Badge key={i} variant="neutral">
                  {t}
                </Badge>
              ))}
            </div>

            <ol className="m-0 list-decimal space-y-1 pl-4 text-[13px] text-[var(--gl-fg)]">
              {sense.glosses.map((g, gIdx) => (
                <li key={gIdx} className="leading-relaxed">
                  {g}
                </li>
              ))}
            </ol>

            {sense.examples && sense.examples.length > 0 && (
              <div className="mt-2 space-y-1 border-l-2 border-[var(--gl-primary-border)] pl-2.5 text-xs text-[var(--gl-fg-secondary)]">
                {sense.examples.map((ex, eIdx) => (
                  <div key={eIdx}>
                    <div className="italic">{ex.source}</div>
                    {ex.translation && (
                      <div className="text-[var(--gl-fg-muted)]">{ex.translation}</div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {sense.synonyms && sense.synonyms.length > 0 && (
              <div className="mt-1.5 text-[11px] text-[var(--gl-fg-muted)]">
                <span className="font-semibold text-[var(--gl-fg-secondary)]">Syn:</span>{' '}
                {sense.synonyms.join(', ')}
              </div>
            )}
          </div>
        ))}
      </div>

      {entry.kanji && entry.kanji.length > 0 && (
        <div className="rounded-xl bg-[var(--gl-surface-subtle)] p-2.5">
          <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--gl-fg-muted)]">
            Kanji Breakdown
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {entry.kanji.map((k, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2 rounded-lg bg-[var(--gl-surface)] p-2 text-[11px]"
              >
                <span className="text-lg font-bold leading-none text-[var(--gl-fg)]">
                  {k.literal}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-[var(--gl-fg-secondary)]">
                      {k.meanings.slice(0, 3).join(', ')}
                    </span>
                    {k.jlpt && (
                      <span className="shrink-0 rounded bg-[var(--gl-primary-soft)] px-1 py-px text-[9px] font-semibold text-[var(--gl-primary)]">
                        N{k.jlpt}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[10px] text-[var(--gl-fg-muted)]">
                    {k.onyomi.slice(0, 2).join('・')}
                    {k.onyomi.length > 0 && k.kunyomi.length > 0 ? ' / ' : ''}
                    {k.kunyomi.slice(0, 2).join('・')}
                    {k.strokeCount ? ` · ${k.strokeCount}画` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="pt-0.5">
        <LocalityPill locality={entry.sourceLocality} providerLabel={entry.providerLabel} />
      </div>
    </div>
  );
}
