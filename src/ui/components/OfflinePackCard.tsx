import { CheckCircle2, Download, Loader2, Trash2, X } from 'lucide-react';
import type { PackRecord } from '../../storage/db';
import type { OfflinePackSpec } from '../../storage/offline-catalog';
import { Badge } from '../primitives/Badge';
import { Button } from '../primitives/Button';

interface OfflinePackCardProps {
  spec: OfflinePackSpec;
  record?: PackRecord;
  onDownload: (spec: OfflinePackSpec) => void;
  onCancel: (spec: OfflinePackSpec) => void;
  onDelete: (spec: OfflinePackSpec) => void;
}

export function OfflinePackCard({
  spec,
  record,
  onDownload,
  onCancel,
  onDelete,
}: OfflinePackCardProps) {
  const status = record?.status;
  const isActive = status === 'downloading' || status === 'parsing' || status === 'indexing';
  const isDeleting = status === 'deleting';
  const isReadyFull = status === 'ready' && record?.tier !== 'starter';
  const isStarter = status === 'ready' && record?.tier === 'starter';
  const isError = status === 'error';
  const downloadDone = status === 'parsing' || status === 'indexing' || status === 'ready';
  const downloadPct = Math.max(0, Math.min(100, record?.downloadPct ?? 0));
  const indexPct = Math.max(0, Math.min(100, record?.indexPct ?? 0));
  const deletePct = Math.max(0, Math.min(100, record?.deletePct ?? 0));

  return (
    <div className="flex flex-col justify-between gap-3 rounded-2xl bg-[var(--gl-surface-subtle)] p-4 text-xs transition-colors">
      <div className="space-y-2">
        {/* Top Row: Pair + Title + Status + Actions */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="azure" className="font-mono text-[10px] tracking-normal">
                {spec.pairLabel}
              </Badge>
              <span className="text-sm font-bold text-[var(--gl-fg)]">{spec.title}</span>
              {isReadyFull && (
                <Badge variant="success">
                  <CheckCircle2 className="h-3 w-3" />
                  Ready
                </Badge>
              )}
              {isStarter && <Badge variant="warning">Starter</Badge>}
              {isActive && (
                <Badge variant="azure">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {status === 'downloading'
                    ? 'Downloading'
                    : status === 'parsing'
                      ? 'Parsing'
                      : 'Indexing'}
                </Badge>
              )}
              {isDeleting && (
                <Badge variant="danger">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Deleting
                </Badge>
              )}
              {isError && <Badge variant="danger">Error</Badge>}
            </div>
            <p className="m-0 text-xs leading-relaxed text-[var(--gl-fg-muted)]">
              {spec.description}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isDeleting ? (
              <Button variant="ghost" size="sm" disabled>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Removing…
              </Button>
            ) : isActive ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onCancel(spec)}
                title="Cancel download"
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </Button>
            ) : isReadyFull ? (
              <Button
                variant="danger"
                size="icon-sm"
                onClick={() => onDelete(spec)}
                title={`Delete ${spec.title}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            ) : isStarter ? (
              <>
                <Button variant="primary" size="sm" onClick={() => onDownload(spec)}>
                  <Download className="h-3.5 w-3.5" />
                  Full ({spec.approxSizeLabel})
                </Button>
                <Button
                  variant="danger"
                  size="icon-sm"
                  onClick={() => onDelete(spec)}
                  title="Remove starter pack"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </>
            ) : (
              <Button variant="primary" size="sm" onClick={() => onDownload(spec)}>
                <Download className="h-3.5 w-3.5" />
                {isError ? 'Retry' : 'Download'}
              </Button>
            )}
          </div>
        </div>

        {/* Standardized Fields Chips */}
        <div className="flex flex-wrap gap-1">
          {spec.fields.map((field) => (
            <span
              key={field}
              className="rounded-md bg-[var(--gl-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gl-fg-secondary)]"
            >
              {field}
            </span>
          ))}
        </div>
      </div>

      {/* Explicit 2-step Download & Index Progress Panel */}
      {isActive && (
        <div className="space-y-2 rounded-xl bg-[var(--gl-surface)] p-3">
          {/* Step 1: Download (0–100%) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="flex min-w-0 items-center gap-1.5 font-semibold text-[var(--gl-fg)]">
                {downloadDone ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--gl-success)]" />
                ) : (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--gl-primary)]" />
                )}
                <span className="shrink-0">1. Download</span>
                {record?.downloadDetail && (
                  <span className="truncate font-normal text-[var(--gl-fg-muted)]">
                    · {record.downloadDetail}
                  </span>
                )}
              </span>
              <span
                className={`shrink-0 font-mono font-semibold ${
                  downloadDone ? 'text-[var(--gl-success)]' : 'text-[var(--gl-primary)]'
                }`}
              >
                {downloadDone ? '100%' : `${downloadPct}%`}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gl-border)]">
              <div
                className="h-full rounded-full transition-all duration-150"
                style={{
                  width: `${downloadDone ? 100 : Math.max(2, downloadPct)}%`,
                  background: downloadDone ? 'var(--gl-success)' : 'var(--gl-grad-primary)',
                }}
              />
            </div>
          </div>

          {/* Step 2: Parse & Index (0–100%) */}
          <div className={`space-y-1 ${!downloadDone ? 'opacity-50' : ''}`}>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="flex min-w-0 items-center gap-1.5 font-semibold text-[var(--gl-fg)]">
                {status === 'parsing' || status === 'indexing' ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--gl-primary)]" />
                ) : (
                  <span className="inline-block h-3.5 w-3.5 shrink-0 rounded-full border border-[var(--gl-border-strong)]" />
                )}
                <span className="shrink-0">2. Index</span>
                {record?.indexDetail && (
                  <span className="truncate font-normal text-[var(--gl-fg-muted)]">
                    · {record.indexDetail}
                  </span>
                )}
              </span>
              <span className="shrink-0 font-mono font-semibold text-[var(--gl-primary)]">
                {!downloadDone
                  ? 'Pending'
                  : status === 'parsing'
                    ? 'Parsing…'
                    : `${indexPct}%`}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gl-border)]">
              {downloadDone && (
                <div
                  className={`h-full rounded-full transition-all duration-150 ${
                    status === 'parsing' ? 'animate-pulse' : ''
                  }`}
                  style={{
                    width: status === 'parsing' ? '100%' : `${Math.max(2, indexPct)}%`,
                    backgroundImage: 'var(--gl-grad-primary)',
                    opacity: status === 'parsing' ? 0.35 : 1,
                  }}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Deletion Progress Panel */}
      {isDeleting && (
        <div className="space-y-1.5 rounded-xl bg-[var(--gl-surface)] p-3">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="flex min-w-0 items-center gap-1.5 font-semibold text-[var(--gl-danger)]">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              <span className="truncate">{record?.deleteDetail ?? 'Removing entries…'}</span>
            </span>
            <span className="shrink-0 font-mono font-semibold text-[var(--gl-danger)]">
              {deletePct}%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gl-border)]">
            <div
              className="h-full rounded-full transition-all duration-150"
              style={{
                width: `${Math.max(3, deletePct)}%`,
                backgroundColor: 'var(--gl-danger)',
              }}
            />
          </div>
        </div>
      )}

      {/* Error Message */}
      {isError && record?.errorMessage && (
        <div className="rounded-lg bg-[var(--gl-danger-soft)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--gl-danger)]">
          {record.errorMessage}
        </div>
      )}

      {/* Footer Meta */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--gl-fg-muted)]">
        <span>
          {record?.status === 'ready'
            ? `${record.entryCount.toLocaleString()} entries indexed${isStarter ? ' (starter)' : ''}`
            : spec.uncompressedSizeLabel
              ? `${spec.approxEntriesLabel} · ${spec.approxSizeLabel} transfer (${spec.uncompressedSizeLabel} uncompressed)`
              : `${spec.approxEntriesLabel} · ${spec.approxSizeLabel}`}
        </span>
        <span className="inline-flex items-center gap-1">
          <a
            href={spec.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--gl-fg-muted)] underline decoration-[var(--gl-border-strong)] underline-offset-2 transition-colors hover:text-[var(--gl-primary)]"
          >
            {spec.sourceName}
          </a>
          <span aria-hidden="true">·</span>
          <a
            href={spec.licenseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--gl-fg-muted)] underline decoration-[var(--gl-border-strong)] underline-offset-2 transition-colors hover:text-[var(--gl-primary)]"
          >
            {spec.license}
          </a>
        </span>
      </div>
    </div>
  );
}
