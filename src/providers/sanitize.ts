const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

/**
 * Strictly DOM-free HTML-to-plain-text sanitizer.
 * Removes script/style elements completely, strips all tags, and decodes entities.
 * Guarantees zero raw HTML ever enters Glossa's canonical domain models.
 */
export function stripHtmlToPlainText(input: string): string {
  if (!input) return '';
  let text = input
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:p|div|li|tr|dd|dt)[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '');

  text = text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    }
    if (entity.startsWith('#')) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });

  // Defense-in-depth: strip any residual angle-bracket tag fragments after entity decoding
  return text.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Validates that a media/audio URL is strictly `https://` (optionally resolving relative paths against a trusted origin).
 */
export function validateHttpsUrl(
  rawUrl?: string,
  trustedBaseOrigin?: string,
  allowedHostSuffixes?: string[],
): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;

  let normalized = trimmed;
  if (normalized.startsWith('//')) {
    normalized = `https:${normalized}`;
  }

  try {
    const parsed = trustedBaseOrigin ? new URL(normalized, trustedBaseOrigin) : new URL(normalized);
    if (parsed.protocol !== 'https:') return undefined;
    if (allowedHostSuffixes && allowedHostSuffixes.length > 0) {
      const host = parsed.hostname.toLowerCase();
      const matched = allowedHostSuffixes.some(
        (suffix) => host === suffix || host.endsWith(`.${suffix}`),
      );
      if (!matched) return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}
