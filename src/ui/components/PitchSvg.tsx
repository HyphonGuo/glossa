import type { PitchAccent } from '../../core/models';

interface PitchSvgProps {
  accent: PitchAccent;
}

const STEP_X = 24;
const HIGH_Y = 7;
const LOW_Y = 20;

export function PitchSvg({ accent }: PitchSvgProps) {
  const { parts, pattern } = accent;
  if (!parts || parts.length === 0) return null;

  const lastPart = parts[parts.length - 1]!;
  const particleHigh = pattern === 0 ? true : lastPart.high && !lastPart.dropAfter;

  const totalNodes = parts.length + 1;
  const width = totalNodes * STEP_X + 8;
  const points: Array<{ x: number; y: number; isParticle: boolean; label: string }> = parts.map(
    (p, idx) => ({
      x: idx * STEP_X + STEP_X / 2 + 4,
      y: p.high ? HIGH_Y : LOW_Y,
      isParticle: false,
      label: p.mora,
    }),
  );
  points.push({
    x: parts.length * STEP_X + STEP_X / 2 + 4,
    y: particleHigh ? HIGH_Y : LOW_Y,
    isParticle: true,
    label: '◦',
  });

  const polylinePoints = points.map((pt) => `${pt.x},${pt.y}`).join(' ');

  return (
    <span className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--gl-surface-subtle)] px-2 py-0.5">
      <svg
        width={width}
        height={38}
        viewBox={`0 0 ${width} 38`}
        role="img"
        aria-label={`Japanese pitch accent pattern ${pattern ?? ''}`}
        className="overflow-visible"
      >
        <polyline
          fill="none"
          stroke="var(--gl-primary)"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polylinePoints}
        />
        {points.map((pt, idx) => (
          <g key={idx}>
            <circle
              cx={pt.x}
              cy={pt.y}
              r={pt.isParticle ? 3 : 3.2}
              fill={pt.isParticle ? 'var(--gl-surface)' : 'var(--gl-primary)'}
              stroke="var(--gl-primary)"
              strokeWidth={1.5}
            />
            {!pt.isParticle && (
              <text
                x={pt.x}
                y={34}
                textAnchor="middle"
                fontSize={10}
                fill="var(--gl-fg-secondary)"
              >
                {pt.label}
              </text>
            )}
          </g>
        ))}
      </svg>
      {typeof pattern === 'number' && (
        <span className="text-[10px] font-semibold text-[var(--gl-primary)]">[{pattern}]</span>
      )}
    </span>
  );
}
