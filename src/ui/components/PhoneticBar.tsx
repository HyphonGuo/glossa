import { Volume2 } from 'lucide-react';
import type { ConcreteLang, Phonetic } from '../../core/models';
import { Button } from '../primitives/Button';
import { PitchSvg } from './PitchSvg';

interface PhoneticBarProps {
  headword: string;
  sourceLang: ConcreteLang;
  phonetics: Phonetic[];
  onPlayAudio: (audioUrl?: string, slow?: boolean) => void;
}

export function PhoneticBar({ headword, phonetics, onPlayAudio }: PhoneticBarProps) {
  const primaryAudio = phonetics.find((p) => p.audioUrl)?.audioUrl;

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--gl-fg-secondary)]">
      <div className="inline-flex items-center gap-1">
        <Button
          variant="soft"
          size="xs"
          onClick={() => onPlayAudio(primaryAudio, false)}
          title={`Pronounce "${headword}" (A)`}
          className="h-6 px-2 font-semibold"
        >
          <Volume2 className="h-3.5 w-3.5" />
          <span>Listen</span>
        </Button>
        <Button
          variant="outline"
          size="xs"
          onClick={() => onPlayAudio(undefined, true)}
          title="Slow pronunciation 0.7x (Shift+A)"
          className="h-6 px-1.5 text-[11px] text-[var(--gl-fg-secondary)]"
        >
          0.7×
        </Button>
      </div>

      {phonetics.map((p, idx) => (
        <span key={idx} className="inline-flex flex-wrap items-center gap-1.5">
          {p.region && (
            <span className="rounded bg-[var(--gl-surface-subtle)] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[var(--gl-fg-muted)]">
              {p.region}
            </span>
          )}

          {p.system === 'pinyin' && p.pinyinSyllables && p.pinyinSyllables.length > 0 ? (
            <span className="font-medium tracking-wide">
              {p.pinyinSyllables.map((syl, sIdx) => (
                <span key={sIdx} data-tone={String(syl.tone)} className="mr-1 font-semibold">
                  {syl.text}
                </span>
              ))}
            </span>
          ) : p.text ? (
            <span className="font-mono text-xs text-[var(--gl-fg-secondary)]">{p.text}</span>
          ) : null}

          {p.audioUrl && p.audioUrl !== primaryAudio && (
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => onPlayAudio(p.audioUrl, false)}
              title={`Play ${p.region?.toUpperCase() ?? ''} audio`}
              className="text-[var(--gl-primary)]"
            >
              <Volume2 className="h-3.5 w-3.5" />
            </Button>
          )}

          {p.pitchAccents && p.pitchAccents.length > 0 && (
            <span className="inline-flex flex-wrap items-center gap-1">
              {p.pitchAccents.slice(0, 2).map((acc, aIdx) => (
                <PitchSvg key={aIdx} accent={acc} />
              ))}
            </span>
          )}
        </span>
      ))}
    </div>
  );
}
