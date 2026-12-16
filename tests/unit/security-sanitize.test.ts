import { describe, expect, it } from 'vitest';
import { cleanMoedictText } from '../../src/providers/dictionary/moedict';
import { parseWiktionaryRestPayload } from '../../src/providers/dictionary/wiktionary';
import { stripHtmlToPlainText, validateHttpsUrl } from '../../src/providers/sanitize';
import { extractYomitanGlossText } from '../../src/storage/pack-manager';

describe('Zero Raw HTML Injection & URL Sanitization', () => {
  it('strips scripts, styles, event handlers, tags, and encoded angle brackets', () => {
    const hostile =
      '<p>Hello <script>alert("xss")</script><img src=x onerror=alert(1)><b>world</b> &amp; &lt;svg onload=1&gt;</p>';
    const clean = stripHtmlToPlainText(hostile);
    expect(clean).not.toContain('<');
    expect(clean).not.toContain('>');
    expect(clean).not.toContain('alert');
    expect(clean).toContain('Hello');
    expect(clean).toContain('world &');
  });

  it('rejects non-HTTPS and untrusted audio URLs', () => {
    expect(validateHttpsUrl('javascript:alert(1)')).toBeUndefined();
    expect(validateHttpsUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(validateHttpsUrl('http://example.com/a.mp3')).toBeUndefined();
    expect(validateHttpsUrl('/assets/audio/test.ogg', 'https://jotoba.de', ['jotoba.de'])).toBe(
      'https://jotoba.de/assets/audio/test.ogg',
    );
    expect(
      validateHttpsUrl('https://evil.example/a.ogg', 'https://jotoba.de', ['jotoba.de']),
    ).toBeUndefined();
  });

  it('sanitizes Wiktionary REST HTML definitions completely into plain text', () => {
    const entries = parseWiktionaryRestPayload(
      {
        en: [
          {
            partOfSpeech: '<b>Noun</b>',
            definitions: [
              {
                definition:
                  '<span class="use-with-mention">A <a href="/wiki/test" onclick="evil()">test</a> &quot;word&quot;.</span><script>steal()</script>',
                examples: ['<i>This is an <b>example</b>.</i>'],
              },
            ],
          },
        ],
      },
      'test',
      'en',
      'en',
      'monolingual',
      'en',
    );

    expect(entries).toHaveLength(1);
    const sense = entries[0]!.senses[0]!;
    expect(sense.partOfSpeech).toBe('Noun');
    expect(sense.glosses[0]).toBe('A test "word".');
    expect(sense.glosses[0]).not.toMatch(/[<>]|script|onclick/);
    expect(sense.examples?.[0]?.source).toBe('This is an example.');
  });

  it('cleans Moedict markup & Yomitan structured content safely', () => {
    expect(cleanMoedictText('`電腦~ <b>測試</b>', 'zh-Hans')).toBe('电脑 测试');

    const yomitanTree = {
      type: 'structured-content',
      content: [
        { tag: 'script', content: 'alert(1)' },
        { tag: 'ruby', content: ['食', { tag: 'rt', content: 'た' }] },
        'べる (to eat)',
      ],
    };
    const gloss = extractYomitanGlossText(yomitanTree);
    expect(gloss).toContain('食');
    expect(gloss).toContain('べる (to eat)');
    expect(gloss).not.toContain('alert');
  });
});
