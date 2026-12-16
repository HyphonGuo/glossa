import { Cloud, Cpu, HardDrive } from 'lucide-react';
import type { ProficiencyBadge, SourceLocality } from '../../core/models';
import { Badge } from '../primitives/Badge';

const BADGE_STYLE: Record<ProficiencyBadge['scale'], string> = {
  oxford: 'bg-[var(--gl-primary-soft)] text-[var(--gl-primary)]',
  collins: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  cet4: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  cet6: 'bg-teal-500/12 text-teal-700 dark:text-teal-300',
  ielts: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  toefl: 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300',
  gre: 'bg-rose-500/12 text-rose-700 dark:text-rose-300',
  gaokao: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  zhongkao: 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300',
  jlpt: 'bg-[var(--gl-primary-soft)] text-[var(--gl-primary)]',
  hsk: 'bg-orange-500/12 text-orange-700 dark:text-orange-300',
  common: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  freq: 'bg-[var(--gl-surface-subtle)] text-[var(--gl-fg-secondary)]',
};

export function Badges({ badges }: { badges: ProficiencyBadge[] }) {
  if (!badges || badges.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {badges.slice(0, 7).map((b, idx) => (
        <span
          key={`${b.scale}-${idx}`}
          className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${BADGE_STYLE[b.scale] ?? BADGE_STYLE.freq}`}
        >
          {b.label}
        </span>
      ))}
    </div>
  );
}

/**
 * Strips any redundant locality suffix already represented by the locality badge
 * (e.g. "ECDICT (Offline)" -> "ECDICT", "Browser Built-in AI (On-Device)" -> "Browser Built-in AI").
 */
function cleanProviderDisplayName(label: string): string {
  return label
    .replace(/\s*\((?:Offline|On-Device|Cloud|Fallback|Free Fallback|BYOK)\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function LocalityPill({
  locality,
  providerLabel,
}: {
  locality: SourceLocality;
  providerLabel: string;
}) {
  const cleanLabel = cleanProviderDisplayName(providerLabel);

  if (locality === 'offline') {
    return (
      <Badge variant="success" title="Offline local dictionary">
        <HardDrive className="h-3 w-3 shrink-0" />
        <span className="truncate">{cleanLabel}</span>
      </Badge>
    );
  }

  if (locality === 'on-device-ai') {
    return (
      <Badge variant="azure" title="On-device browser translation">
        <Cpu className="h-3 w-3 shrink-0" />
        <span className="truncate">{cleanLabel}</span>
      </Badge>
    );
  }

  return (
    <Badge variant="neutral" title="Cloud provider">
      <Cloud className="h-3 w-3 shrink-0" />
      <span className="truncate">{cleanLabel}</span>
    </Badge>
  );
}
