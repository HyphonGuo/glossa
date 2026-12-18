import { useId } from 'react';

export interface GlossaLogoProps {
  /**
   * - `app`: Full Azure rounded-squircle app icon with the fanned gloss deck.
   * - `glyph`: Transparent-background fanned deck tuned for circular trigger buttons.
   */
  variant?: 'app' | 'glyph';
  className?: string;
  ariaLabel?: string;
}

/**
 * Glossa brand mark — Fanned Gloss Deck:
 * A crisp solid-white dictionary entry card (`文` + gloss underline) fanned over
 * a frosted translucent translation card (`A`). All glyphs are geometric vector paths.
 */
export function GlossaLogo({
  variant = 'app',
  className,
  ariaLabel = 'Glossa',
}: GlossaLogoProps) {
  const gradId = `glossa-logo-bg-${useId().replace(/:/g, '')}`;

  if (variant === 'glyph') {
    return (
      <svg
        viewBox="8 6 112 112"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden={ariaLabel ? undefined : true}
        aria-label={ariaLabel || undefined}
        role={ariaLabel ? 'img' : undefined}
      >
        {/* Back frosted translation card with A */}
        <g transform="translate(79, 55) rotate(14)">
          <rect
            x="-28"
            y="-36"
            width="56"
            height="72"
            rx="15"
            fill="rgba(255,255,255,0.48)"
            stroke="rgba(255,255,255,0.4)"
            strokeWidth="1.5"
          />
          <g
            transform="translate(10.5, -11) scale(0.76)"
            fill="none"
            stroke="#ffffff"
            strokeWidth="6.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M-11 14 L0 -14 L11 14" />
            <path d="M-6.8 5 L6.8 5" />
          </g>
        </g>

        {/* Subtle depth shadow under front card */}
        <g transform="translate(51, 72) rotate(-6)">
          <rect x="-30" y="-38" width="60" height="76" rx="16" fill="rgba(0,38,84,0.22)" />
        </g>

        {/* Front solid white dictionary card with 文 + gloss bar */}
        <g transform="translate(49, 69) rotate(-6)">
          <rect x="-30" y="-38" width="60" height="76" rx="16" fill="#ffffff" />
          <g
            transform="translate(0, -8) scale(1.1)"
            fill="none"
            stroke="#0078d4"
            strokeWidth="5.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M0 -14 L0 -7" />
            <path d="M-13.5 -6.5 L13.5 -6.5" />
            <path d="M7 -5.5 C5 4.5, -2.5 11.5, -12.5 15" />
            <path d="M-7 -2.5 C-3 5.5, 3.5 11.5, 12.5 15" />
          </g>
          <rect x="-15.5" y="19" width="31" height="6.2" rx="3.1" fill="#6cc0ff" />
        </g>
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 128 128"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label={ariaLabel}
      role="img"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1ea0ff" />
          <stop offset="56%" stopColor="#0074cf" />
          <stop offset="100%" stopColor="#004d94" />
        </linearGradient>
      </defs>

      <rect x="0" y="0" width="128" height="128" rx="30" fill={`url(#${gradId})`} />
      <rect
        x="1"
        y="1"
        width="126"
        height="126"
        rx="29"
        stroke="rgba(255,255,255,0.24)"
        strokeWidth="2"
      />

      {/* Back fanned frosted translation card with A */}
      <g transform="translate(77, 56) rotate(14)">
        <rect
          x="-27"
          y="-35"
          width="54"
          height="70"
          rx="15"
          fill="rgba(255,255,255,0.46)"
          stroke="rgba(255,255,255,0.42)"
          strokeWidth="1.5"
        />
        <g
          transform="translate(10, -11) scale(0.74)"
          fill="none"
          stroke="#ffffff"
          strokeWidth="6.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M-11 14 L0 -14 L11 14" />
          <path d="M-6.8 5 L6.8 5" />
        </g>
      </g>

      {/* Subtle ambient shadow behind front card */}
      <g transform="translate(52, 71) rotate(-6)">
        <rect x="-29" y="-36" width="58" height="72" rx="16" fill="rgba(0,38,84,0.24)" />
      </g>

      {/* Front solid white dictionary card with 文 + gloss bar */}
      <g transform="translate(50, 68) rotate(-6)">
        <rect x="-29" y="-36" width="58" height="72" rx="16" fill="#ffffff" />
        <g
          transform="translate(0, -8) scale(1.06)"
          fill="none"
          stroke="#0078d4"
          strokeWidth="5.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M0 -14 L0 -7" />
          <path d="M-13.5 -6.5 L13.5 -6.5" />
          <path d="M7 -5.5 C5 4.5, -2.5 11.5, -12.5 15" />
          <path d="M-7 -2.5 C-3 5.5, 3.5 11.5, 12.5 15" />
        </g>
        <rect x="-15" y="18" width="30" height="6" rx="3" fill="#6cc0ff" />
      </g>
    </svg>
  );
}
