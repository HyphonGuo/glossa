import { Download, Volume2 } from 'lucide-react';
import { useState } from 'react';
import type { TranslationResult } from '../../core/models';
import { downloadBuiltInTranslatorWithGesture } from '../../providers/translation/builtin-ai';
import { Button } from '../primitives/Button';
import { LocalityPill } from './Badges';

interface TranslationViewProps {
  result: TranslationResult;
  fallbackFromDictionary?: boolean;
  onPlayAudio?: (slow?: boolean) => void;
  onModelDownloaded?: () => void;
}

export function TranslationView({
  result,
  fallbackFromDictionary,
  onPlayAudio,
  onModelDownloaded,
}: TranslationViewProps) {
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadErr, setDownloadErr] = useState<string | null>(null);

  const handleDownloadModel = async () => {
    const offer = result.builtInAiOfferDownload;
    if (!offer) return;
    setDownloadErr(null);
    setDownloadProgress(0);
    const res = await downloadBuiltInTranslatorWithGesture(
      offer.sourceLanguage,
      offer.targetLanguage,
      (pct) => setDownloadProgress(pct),
    );
    if (res.ok) {
      onModelDownloaded?.();
    } else {
      setDownloadProgress(null);
      setDownloadErr(res.error ?? 'Model download failed');
    }
  };

  return (
    <div className="space-y-2.5">
      {fallbackFromDictionary && (
        <div className="rounded-xl bg-[var(--gl-surface-subtle)] px-3 py-1.5 text-[11px] text-[var(--gl-fg-secondary)]">
          No dictionary entry found · Translated automatically
        </div>
      )}

      <div className="rounded-xl bg-[var(--gl-surface-subtle)] p-3 text-xs text-[var(--gl-fg-secondary)]">
        <div className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--gl-fg-muted)]">
          <span>Source · {result.detectedSourceLang}</span>
          {onPlayAudio && (
            <span className="inline-flex items-center gap-1">
              <Button variant="ghost" size="icon-xs" onClick={() => onPlayAudio(false)} title="Listen (A)">
                <Volume2 className="h-3.5 w-3.5" />
              </Button>
              <Button variant="ghost" size="xs" onClick={() => onPlayAudio(true)} title="Slow 0.7x (Shift+A)" className="h-5 px-1.5 text-[10px]">
                0.7×
              </Button>
            </span>
          )}
        </div>
        <div className="leading-relaxed">{result.sourceText}</div>
      </div>

      <div
        style={{ backgroundImage: 'var(--gl-grad-translation)' }}
        className="rounded-xl p-3.5 text-[14px] font-medium leading-relaxed text-[var(--gl-fg)]"
      >
        {result.translatedText}
        {result.isPartial && (
          <span className="ml-1 inline-block animate-pulse text-[var(--gl-primary)]">▍</span>
        )}
      </div>

      {result.alternatives && result.alternatives.length > 0 && (
        <div className="space-y-1 text-xs text-[var(--gl-fg-secondary)]">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--gl-fg-muted)]">
            Alternatives
          </div>
          {result.alternatives.map((alt, i) => (
            <div key={i} className="rounded-lg bg-[var(--gl-surface-subtle)] px-3 py-1.5">
              {alt}
            </div>
          ))}
        </div>
      )}

      {result.builtInAiOfferDownload && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--gl-primary-soft)] px-3 py-2.5 text-[11px] text-[var(--gl-fg)]">
          <span className="leading-snug">
            {downloadProgress !== null
              ? `Downloading on-device model… ${downloadProgress}%`
              : downloadErr ?? 'Free offline browser AI model is available for this language pair.'}
          </span>
          {downloadProgress === null && (
            <Button variant="primary" size="xs" onClick={handleDownloadModel} className="shrink-0">
              <Download className="h-3 w-3" />
              Download
            </Button>
          )}
        </div>
      )}

      <div className="pt-0.5">
        <LocalityPill locality={result.sourceLocality} providerLabel={result.providerLabel} />
      </div>
    </div>
  );
}
