import { Cloud, Cpu, HardDrive } from 'lucide-react';
import type { SourceLocality } from '../../core/models';
import { Badge } from '../primitives/Badge';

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
