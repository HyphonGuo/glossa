import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { OFFLINE_PACK_CATALOG } from '../../src/storage/offline-catalog';
import {
  mergeKaikkiEnJaZip,
  parseCedictText,
  parseEcdictCsvRow,
  parseEjdictTxtZip,
  parseKaikkiEnIpaZip,
  parseKanjidicZip,
  parseKanjiumPitchZip,
  parseMoedictRevisedEntries,
  parseOewnZip,
  parseYomitanZipToJa,
  parseYomitanZipToZh,
} from '../../src/storage/offline-parsers';

describe('Offline Dictionary Catalog & Standardized Parsers (All 9 Pairs + 3 Enrichments)', () => {
  it('declares all 9 language pairs and 3 lexical enrichments with valid upstream origins', () => {
    const dicts = OFFLINE_PACK_CATALOG.filter((p) => p.category === 'dictionary');
    const enrichments = OFFLINE_PACK_CATALOG.filter((p) => p.category === 'enrichment');

    expect(dicts.map((d) => d.packId).sort()).toEqual([
      'en-en',
      'en-ja',
      'en-zh',
      'ja-en',
      'ja-ja',
      'ja-zh',
      'zh-en',
      'zh-ja',
      'zh-zh',
    ]);
    expect(enrichments.map((e) => e.packId).sort()).toEqual([
      'meta-en-ipa',
      'meta-ja-kanji',
      'meta-ja-pitch',
    ]);
    for (const item of OFFLINE_PACK_CATALOG) {
      expect(item.downloadUrls.length).toBeGreaterThan(0);
      expect(item.permissionOrigins.length).toBeGreaterThan(0);
    }
  });

  it('1. parses ECDICT CSV rows into standardized EnDictRecord with badges, IPA & inflection forms', () => {
    const header = parseEcdictCsvRow('word,phonetic,definition,translation,pos,collins,oxford,tag,bnc,frq,exchange');
    expect(header).toBeNull();

    const row = parseEcdictCsvRow(
      'run,rʌn,"v. move fast","v. 跑, 运行\\nn. 奔跑",v:60/n:40,5,1,cet4 ielts,295,310,p:ran/d:run/i:running/3:runs',
    );
    expect(row).not.toBeNull();
    expect(row?.packId).toBe('en-zh');
    expect(row?.ipa).toEqual([{ text: '/rʌn/' }]);
    expect(row?.badges?.some((b) => b.scale === 'oxford')).toBe(true);
    expect(row?.badges?.some((b) => b.scale === 'collins')).toBe(true);
    expect(row?.inflectionForms?.some((f) => f.form === 'ran')).toBe(true);
    expect(row?.senses).toHaveLength(2);
    expect(row?.senses[0]?.pos).toBe('verb');
  });

  it('2. parses Open English WordNet JSON zip into standardized EnDictRecord with examples, synonyms & antonyms', () => {
    const zip = zipSync({
      'oewn/entries-a.json': strToU8(
        JSON.stringify({
          bright: {
            a: {
              pronunciation: [{ value: 'bɹaɪt', variety: 'US' }, { value: 'bɹaɪt', variety: 'GB' }],
              sense: [{ id: 'bright%3:00:00::', synset: '001-a', antonym: ['dim%3:00:00::'] }],
            },
          },
          dim: {
            a: {
              sense: [{ id: 'dim%3:00:00::', synset: '002-a' }],
            },
          },
        }),
      ),
      'oewn/adj.all.json': strToU8(
        JSON.stringify({
          '001-a': {
            definition: ['emitting or reflecting light readily'],
            example: [{ text: 'a bright sunny day' }],
            members: ['bright', 'luminous'],
          },
          '002-a': {
            definition: ['lacking in light'],
            members: ['dim'],
          },
        }),
      ),
    });

    const records = parseOewnZip(zip);
    const bright = records.find((r) => r.wordLower === 'bright');
    expect(bright).toBeDefined();
    expect(bright?.packId).toBe('en-en');
    expect(bright?.ipa).toEqual([
      { text: '/bɹaɪt/', region: 'us' },
      { text: '/bɹaɪt/', region: 'uk' },
    ]);
    expect(bright?.senses[0]?.pos).toBe('adj');
    expect(bright?.senses[0]?.glosses).toContain('emitting or reflecting light readily');
    expect(bright?.senses[0]?.examples?.[0]?.source).toBe('a bright sunny day');
    expect(bright?.senses[0]?.synonyms).toContain('luminous');
    expect(bright?.senses[0]?.antonyms).toContain('dim');
  });

  it('3. parses and merges EJDict TSV zip + Kaikki EN->JA zip into standardized EnDictRecord[]', () => {
    const ejZip = zipSync({
      'ejdic-hand-utf8.txt': strToU8('apple\tリンゴ / 林檎\nwater,Water\t水 / 飲料水\n'),
    });
    const ktyZip = zipSync({
      'term_bank_1.json': strToU8(
        JSON.stringify([
          ['apple', '', 'n', '', 0, [{ type: 'structured-content', content: 'りんご (果物)' }]],
          ['algorithm', '', 'n', '', 0, ['アルゴリズム']],
        ]),
      ),
    });

    const baseMap = parseEjdictTxtZip(ejZip);
    expect(baseMap.get('apple')?.senses[0]?.glosses).toEqual(['リンゴ', '林檎']);

    const merged = mergeKaikkiEnJaZip(baseMap, ktyZip);
    const apple = merged.find((r) => r.wordLower === 'apple');
    const algo = merged.find((r) => r.wordLower === 'algorithm');
    expect(apple?.senses).toHaveLength(2);
    expect(algo?.senses[0]?.pos).toBe('noun');
    expect(algo?.senses[0]?.glosses).toEqual(['アルゴリズム']);
  });

  it('4. parses CC-CEDICT raw text into standardized Simplified ZhDictRecord[]', () => {
    const records = parseCedictText(
      '# comment line\n電腦 电脑 [dian4 nao3] /computer/CL:臺|台[tai2]/\n',
    );
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      packId: 'zh-en',
      headword: '电脑',
      pinyin: 'dian4 nao3',
    });
    expect(records[0]?.senses[0]?.glosses[0]).toBe('computer');
  });

  it('5. parses Moedict Revised JSON into standardized Simplified ZhDictRecord[] skipping PUA placeholders & cleaning tokens', () => {
    const records = parseMoedictRevisedEntries([
      { title: '{[8ff0]}', heteronyms: [{ definitions: [{ def: 'placeholder' }] }] },
      {
        title: '漫長',
        heteronyms: [
          {
            pinyin: 'màn cháng',
            definitions: [
              {
                type: '形容詞',
                def: '`長遠~而無止境的。',
                example: ['如：「`漫長~的歲月」。'],
                synonyms: '悠長、久遠',
                antonyms: '短暫',
              },
            ],
          },
        ],
      },
    ]);

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      packId: 'zh-zh',
      headword: '漫长',
      pinyin: 'màn cháng',
    });
    expect(records[0]?.senses[0]?.pos).toBe('形容词');
    expect(records[0]?.senses[0]?.glosses[0]).toBe('长远而无止境的。');
    expect(records[0]?.senses[0]?.synonyms).toEqual(['悠长', '久远']);
    expect(records[0]?.senses[0]?.antonyms).toEqual(['短暂']);
  });

  it('6. parses Kaikki ZH->JA and JMdict/Kaikki JA->EN/ZH/JA zips safely stripping HTML & backlinks and deduplicating senses', () => {
    const zhJaZip = zipSync({
      'term_bank_1.json': strToU8(
        JSON.stringify([
          ['學習', '', 'v', '', 0, ['学ぶ', { tag: 'a', data: { content: 'backlink' }, content: 'Wiktionary' }]],
          ['学习', '', 'v', '', 0, ['学ぶ']],
        ]),
      ),
    });
    const zhJa = parseYomitanZipToZh(zhJaZip, 'zh-ja', 'ja');
    expect(zhJa).toHaveLength(1);
    expect(zhJa[0]?.headword).toBe('学习');
    expect(zhJa[0]?.senses).toHaveLength(1);
    expect(zhJa[0]?.senses[0]?.glosses).toEqual(['学ぶ']);

    const jaZip = zipSync({
      'term_bank_1.json': strToU8(
        JSON.stringify([
          [
            '食べる',
            'たべる',
            '⭐ v1',
            'v1',
            200,
            [
              {
                type: 'structured-content',
                content: [
                  { tag: 'ul', data: { content: 'glosses' }, content: [{ tag: 'li', content: '<b>to eat</b>' }] },
                  { tag: 'div', data: { content: 'examples' }, content: 'リンゴを食べる。' },
                ],
              },
            ],
          ],
        ]),
      ),
    });
    const jaEn = parseYomitanZipToJa(jaZip, 'ja-en', 'en');
    expect(jaEn).toHaveLength(1);
    expect(jaEn[0]).toMatchObject({
      packId: 'ja-en',
      targetLang: 'en',
      expression: '食べる',
      reading: 'たべる',
      grammarTags: ['v1'],
      badges: [{ scale: 'common', label: 'Common' }],
    });
    expect(jaEn[0]?.senses[0]?.glosses).toEqual(['to eat']);
    expect(jaEn[0]?.senses[0]?.examples?.[0]?.source).toBe('リンゴを食べる。');

    // Kaikki JA->ZH nested details-entry-examples + readingIndex enrichment
    const jaZhZip = zipSync({
      'term_bank_1.json': strToU8(
        JSON.stringify([
          [
            '日本語',
            '',
            '',
            'n',
            0,
            [
              {
                type: 'structured-content',
                content: [
                  {
                    tag: 'ol',
                    data: { content: 'glosses' },
                    content: [
                      {
                        tag: 'li',
                        content: [
                          {
                            tag: 'div',
                            content: [
                              '日語',
                              {
                                tag: 'details',
                                data: { content: 'details-entry-examples' },
                                content: [
                                  { tag: 'summary', data: { content: 'summary-entry' }, content: '1 例' },
                                  {
                                    tag: 'div',
                                    data: { content: 'example-sentence' },
                                    content: [
                                      { tag: 'div', data: { content: 'example-sentence-a' }, content: '日本語を話す。' },
                                      { tag: 'div', data: { content: 'example-sentence-b' }, content: '說日語。' },
                                    ],
                                  },
                                ],
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          ],
        ]),
      ),
    });
    const jaZh = parseYomitanZipToJa(jaZhZip, 'ja-zh', 'zh', new Map([['日本語', 'にほんご']]));
    expect(jaZh).toHaveLength(1);
    expect(jaZh[0]?.reading).toBe('にほんご');
    expect(jaZh[0]?.senses[0]?.glosses).toEqual(['日语']);
    expect(jaZh[0]?.senses[0]?.examples).toEqual([
      { source: '日本語を話す。', translation: '说日语。' },
    ]);
  });

  it('7. parses Kanjium Pitch Accents, KANJIDIC2, and Kaikki English IPA into packId-scoped provider-agnostic enrichment records', () => {
    const pitchZip = zipSync({
      'term_meta_bank_1.json': strToU8(
        JSON.stringify([
          ['日本', 'pitch', { reading: 'にほん', pitches: [{ position: 2 }] }],
          ['日本', 'pitch', { reading: 'にっぽん', pitches: [{ position: 3 }] }],
        ]),
      ),
    });
    const pitches = parseKanjiumPitchZip(pitchZip);
    expect(pitches).toHaveLength(2);
    expect(pitches.find((p) => p.reading === 'にほん')).toMatchObject({
      packId: 'meta-ja-pitch',
      positions: [2],
    });

    const kanjiZip = zipSync({
      'kanji_bank_1.json': strToU8(
        JSON.stringify([
          ['学', 'ガク', 'まな.ぶ', '', ['study', 'learning'], { jlpt: '4', grade: '1', strokes: '8', freq: '63' }],
        ]),
      ),
    });
    const kanjis = parseKanjidicZip(kanjiZip);
    expect(kanjis).toEqual([
      {
        packId: 'meta-ja-kanji',
        literal: '学',
        onyomi: ['ガク'],
        kunyomi: ['まな.ぶ'],
        meanings: ['study', 'learning'],
        jlpt: 4,
        grade: 1,
        strokeCount: 8,
        frequencyRank: 63,
      },
    ]);

    const ipaZip = zipSync({
      'term_meta_bank_1.json': strToU8(
        JSON.stringify([
          [
            'schedule',
            'ipa',
            {
              transcriptions: [
                { ipa: '/ˈʃɛd͡ʒuːl/', tags: [] },
                { ipa: '/ˈskɛdʒuːl/', tags: ['🇺🇸 US'] },
                { ipa: '/ˈʃɛdjuːl/', tags: ['🇬🇧 UK'] },
              ],
            },
          ],
        ]),
      ),
    });
    const ipas = parseKaikkiEnIpaZip(ipaZip);
    expect(ipas).toEqual([
      {
        packId: 'meta-en-ipa',
        wordLower: 'schedule',
        ipas: [
          { text: '/ˈskɛdʒuːl/', region: 'us' },
          { text: '/ˈʃɛdjuːl/', region: 'uk' },
        ],
      },
    ]);
  });
});
