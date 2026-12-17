/**
 * Build-time ETL script producing compact gzipped offline packs for Glossa:
 *   - public/packs/ecdict-core.jsonl.gz  (from skywind3000/ECDICT CSV, or built-in learner seed)
 *   - public/packs/cedict-full.jsonl.gz  (from MDBG CC-CEDICT cedict_ts.u8, or built-in learner seed)
 *
 * Usage:
 *   npx tsx scripts/build-dict-packs.ts                     # builds from ./data/{ecdict.csv,cedict_ts.u8} if present, else starter learner packs
 *   npx tsx scripts/build-dict-packs.ts --ecdict path.csv --cedict path.u8 --full
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync, strToU8 } from 'fflate';
import type { RawCedictStarterRow, RawEcdictStarterRow } from '../src/storage/offline-parsers';
import { parseEcdictExchange } from '../src/linguistics/deinflect-en';

const OUT_DIR = resolve(process.cwd(), 'public/packs');
mkdirSync(OUT_DIR, { recursive: true });

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function buildEcdictFromCsv(csvPath: string, full: boolean): RawEcdictStarterRow[] {
  const text = readFileSync(csvPath, 'utf8');
  const lines = text.split(/\r?\n/);
  const records: RawEcdictStarterRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cols = parseCsvLine(line);
    const headword = (cols[0] ?? '').trim();
    if (!headword) continue;

    const phonetic = (cols[1] ?? '').trim() || undefined;
    const definition = (cols[2] ?? '').trim() || undefined;
    const translation = (cols[3] ?? '').trim() || undefined;
    const pos = (cols[4] ?? '').trim() || undefined;
    const collins = Number(cols[5] ?? 0) || undefined;
    const oxford = Number(cols[6] ?? 0) || undefined;
    const tag = (cols[7] ?? '').trim() || undefined;
    const bnc = Number(cols[8] ?? 0) || undefined;
    const frq = Number(cols[9] ?? 0) || undefined;
    const exchange = (cols[10] ?? '').trim() || undefined;

    const exch = parseEcdictExchange(exchange);
    const isCore =
      full ||
      Boolean(tag) ||
      oxford === 1 ||
      (collins !== undefined && collins >= 1) ||
      (bnc !== undefined && bnc > 0 && bnc <= 60000) ||
      (frq !== undefined && frq > 0 && frq <= 60000) ||
      Boolean(exch.lemma);

    if (!isCore) continue;

    records.push({
      wordLower: headword.toLowerCase(),
      headword,
      phonetic,
      definition,
      translation,
      pos,
      collins,
      oxford,
      tag,
      bnc,
      frq,
      exchange,
      lemma: exch.lemma,
    });
  }
  return records;
}

function buildCedictFromFile(filePath: string): RawCedictStarterRow[] {
  const text = readFileSync(filePath, 'utf8');
  const lines = text.split(/\r?\n/);
  const records: RawCedictStarterRow[] = [];
  const regex = /^(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+\/(.+)\/\s*$/;

  for (const line of lines) {
    if (!line || line.startsWith('#')) continue;
    const m = line.match(regex);
    if (!m) continue;
    const traditional = m[1]!;
    const simplified = m[2]!;
    const pinyin = m[3]!.trim();
    const glosses = m[4]!
      .split('/')
      .map((g) => g.trim())
      .filter(Boolean);
    if (glosses.length === 0) continue;
    records.push({ simplified, traditional, pinyin, glosses });
  }
  return records;
}

const STARTER_ECDICT: RawEcdictStarterRow[] = [
  {
    wordLower: 'ephemeral',
    headword: 'ephemeral',
    phonetic: 'ɪˈfemərəl',
    definition: 'a. lasting for a very short time',
    translation: 'a. 短暂的, 朝生暮死的, 转瞬即逝的\nn. 短命的事物',
    collins: 2,
    tag: 'gre ielts toefl',
    bnc: 12450,
  },
  {
    wordLower: 'run',
    headword: 'run',
    phonetic: 'rʌn',
    definition: 'v. move at a speed faster than a walk\nn. an act or spell of running',
    translation: 'v. 跑, 奔跑, 运行, 经营\nn. 奔跑, 运行, 航程',
    collins: 5,
    oxford: 1,
    tag: 'zk gk cet4 cet6 ielts toefl',
    bnc: 295,
    exchange: 'p:ran/d:run/i:running/3:runs',
  },
  {
    wordLower: 'ran',
    headword: 'ran',
    phonetic: 'ræn',
    definition: 'v. past tense of run',
    translation: 'v. 跑(run的过去式)',
    exchange: '0:run/1:p',
    lemma: 'run',
  },
  {
    wordLower: 'ubiquitous',
    headword: 'ubiquitous',
    phonetic: 'juːˈbɪkwɪtəs',
    definition: 'a. present, appearing, or found everywhere',
    translation: 'a. 无处不在的, 普遍存在的',
    collins: 2,
    tag: 'cet6 ielts toefl gre',
    bnc: 9800,
  },
  {
    wordLower: 'pragmatic',
    headword: 'pragmatic',
    phonetic: 'præɡˈmætɪk',
    definition: 'a. dealing with things sensibly and realistically',
    translation: 'a. 务实的, 实用主义的',
    collins: 3,
    oxford: 1,
    tag: 'cet6 ielts toefl gre',
    bnc: 6500,
  },
  {
    wordLower: 'lexicon',
    headword: 'lexicon',
    phonetic: 'ˈleksɪkən',
    definition: 'n. the vocabulary of a person, language, or branch of knowledge',
    translation: 'n. 词典, 词汇表, 专门词汇',
    collins: 1,
    tag: 'gre toefl',
    bnc: 14000,
  },
  {
    wordLower: 'language',
    headword: 'language',
    phonetic: 'ˈlæŋɡwɪdʒ',
    definition: 'n. the principal method of human communication',
    translation: 'n. 语言, 语言文字, 表达方式',
    collins: 5,
    oxford: 1,
    tag: 'zk gk cet4 ielts',
    bnc: 410,
  },
  {
    wordLower: 'translation',
    headword: 'translation',
    phonetic: 'trænzˈleɪʃn',
    definition: 'n. the process of translating words or text from one language into another',
    translation: 'n. 翻译, 译文, 转化',
    collins: 4,
    oxford: 1,
    tag: 'zk gk cet4 cet6 ielts',
    bnc: 1850,
  },
  {
    wordLower: 'serendipity',
    headword: 'serendipity',
    phonetic: 'ˌserənˈdɪpəti',
    definition: 'n. the occurrence of events by chance in a happy or beneficial way',
    translation: 'n. 意外发现珍奇事物的运气, 机缘巧合',
    collins: 1,
    tag: 'gre',
  },
  {
    wordLower: 'resilient',
    headword: 'resilient',
    phonetic: 'rɪˈzɪliənt',
    definition: 'a. able to withstand or recover quickly from difficult conditions',
    translation: 'a. 有弹性的, 适应力强的, 能迅速恢复的',
    collins: 3,
    oxford: 1,
    tag: 'cet6 ielts toefl gre',
    bnc: 7200,
  },
];

const STARTER_CEDICT: RawCedictStarterRow[] = [
  { simplified: '学习', traditional: '學習', pinyin: 'xue2 xi2', glosses: ['to learn', 'to study'] },
  { simplified: '语言', traditional: '語言', pinyin: 'yu3 yan2', glosses: ['language', 'speech'] },
  { simplified: '翻译', traditional: '翻譯', pinyin: 'fan1 yi4', glosses: ['to translate', 'to interpret', 'translator', 'translation'] },
  { simplified: '词典', traditional: '詞典', pinyin: 'ci2 dian3', glosses: ['dictionary'] },
  { simplified: '电脑', traditional: '電腦', pinyin: 'dian4 nao3', glosses: ['computer'] },
  { simplified: '自然语言', traditional: '自然語言', pinyin: 'zi4 ran2 yu3 yan2', glosses: ['natural language'] },
  { simplified: '中国', traditional: '中國', pinyin: 'Zhong1 guo2', glosses: ['China'] },
  { simplified: '旅行', traditional: '旅行', pinyin: 'lv3 xing2', glosses: ['to travel', 'journey', 'trip'] },
  { simplified: '经济', traditional: '經濟', pinyin: 'jing1 ji4', glosses: ['economy', 'economic'] },
  { simplified: '信息', traditional: '信息', pinyin: 'xin4 xi1', glosses: ['information', 'news', 'message'] },
  { simplified: '勉强', traditional: '勉強', pinyin: 'mian3 qiang3', glosses: ['to do with difficulty', 'to force sb to do sth', 'reluctant', 'barely enough'] },
];

function writeGzippedJsonl(outPath: string, rows: unknown[]): { bytes: number; sha256: string } {
  const jsonl = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
  const gz = gzipSync(strToU8(jsonl), { level: 9 });
  writeFileSync(outPath, gz);
  const sha256 = createHash('sha256').update(gz).digest('hex');
  return { bytes: gz.byteLength, sha256 };
}

function main() {
  const args = process.argv.slice(2);
  const getArg = (flag: string) => {
    const idx = args.indexOf(flag);
    return idx !== -1 ? args[idx + 1] : undefined;
  };
  const isFull = args.includes('--full');
  const ecdictPath = getArg('--ecdict') ?? resolve(process.cwd(), 'data/ecdict.csv');
  const cedictPath = getArg('--cedict') ?? resolve(process.cwd(), 'data/cedict_ts.u8');

  const ecdictRows = existsSync(ecdictPath)
    ? buildEcdictFromCsv(ecdictPath, isFull)
    : STARTER_ECDICT;
  const ecdictFile = resolve(OUT_DIR, isFull ? 'ecdict-full.jsonl.gz' : 'ecdict-core.jsonl.gz');
  const ecdictOut = writeGzippedJsonl(ecdictFile, ecdictRows);
  console.log(
    `[ECDICT] Wrote ${ecdictRows.length} entries -> ${ecdictFile} (${ecdictOut.bytes} bytes, sha256=${ecdictOut.sha256.slice(0, 12)}…)`,
  );

  const cedictRows = existsSync(cedictPath) ? buildCedictFromFile(cedictPath) : STARTER_CEDICT;
  const cedictFile = resolve(OUT_DIR, 'cedict-full.jsonl.gz');
  const cedictOut = writeGzippedJsonl(cedictFile, cedictRows);
  console.log(
    `[CC-CEDICT] Wrote ${cedictRows.length} entries -> ${cedictFile} (${cedictOut.bytes} bytes, sha256=${cedictOut.sha256.slice(0, 12)}…)`,
  );
}

main();
