import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'bun:test';
import { parsePtMonth, selectLatestReference, type ReferenceEntry } from './rules';

const SAMPLES_DIR = join(import.meta.dir, '..', '..', '..', 'docs', 'samples', 'fipe');

const isString = (value: unknown): value is string => typeof value === 'string';
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const monthOf = (entry: unknown): unknown => (isRecord(entry) ? entry.month : undefined);

/** The captured FipeAPI payloads, in file name order. */
function readSamples(): unknown[] {
  const files = readdirSync(SAMPLES_DIR).filter((file) => file.endsWith('.json')).sort();
  return files.map((file) => JSON.parse(readFileSync(join(SAMPLES_DIR, file), 'utf8')) as unknown);
}

function readSample(name: string): unknown {
  return JSON.parse(readFileSync(join(SAMPLES_DIR, name), 'utf8')) as unknown;
}

/**
 * Every month label found in the captured FipeAPI payloads: the `month` of each
 * /references entry, the `referenceMonth` of each price response and the `month`
 * of each history entry.
 */
function readSampleMonthLabels(): string[] {
  const labels: string[] = [];
  for (const payload of readSamples()) {
    if (Array.isArray(payload)) {
      labels.push(...payload.map(monthOf).filter(isString));
    } else if (isRecord(payload)) {
      if (isString(payload.referenceMonth)) labels.push(payload.referenceMonth);
      if (Array.isArray(payload.priceHistory)) labels.push(...payload.priceHistory.map(monthOf).filter(isString));
    }
  }
  return labels;
}

/** Every entry of the captured GET /references response. */
const REFERENCES = readSample('references.json') as ReferenceEntry[];

describe('parsePtMonth', () => {
  it('parses the "/references" format "month/year"', () => {
    expect(parsePtMonth('dezembro/2026')).toEqual({ year: 2026, month: 12 });
  });

  it('parses the price and history format "month de year"', () => {
    expect(parsePtMonth('dezembro de 2026')).toEqual({ year: 2026, month: 12 });
  });

  it('ignores case, accents, non-breaking spaces and surrounding whitespace', () => {
    expect(parsePtMonth(' MARÇO\u00A0de 2026 ')).toEqual({ year: 2026, month: 3 });
  });

  it('returns null for anything that is not one of those two formats', () => {
    const malformed = [
      '',
      'dezembro',
      'dezembro de 26',
      'dezembro 2026',
      'dezembro-de-2026',
      '2026-12',
      'dez/2026',
      'foo/2026',
      'dezembro/2026/1',
      'dezembro de 2026 x',
    ];
    expect(malformed.map(parsePtMonth)).toEqual(malformed.map(() => null));
  });

  it('parses every month label of the captured FipeAPI samples', () => {
    const labels = readSampleMonthLabels();
    expect(labels).toHaveLength(338);
    expect(labels.filter((label) => parsePtMonth(label) === null)).toEqual([]);
  });
});

describe('selectLatestReference', () => {
  it('selects the chronologically latest entry of /references', () => {
    expect(selectLatestReference(REFERENCES)).toEqual({
      ok: true,
      value: { code: '340', year: 2026, month: 12, key: '2026-12' },
    });
  });

  it('selects by calendar month, never by the largest code', () => {
    const codes100to116 = REFERENCES.filter((entry) => {
      const code = Number(entry.code);
      return code >= 100 && code <= 116;
    });
    expect(selectLatestReference(codes100to116)).toEqual({
      ok: true,
      value: { code: '111', year: 2005, month: 12, key: '2005-12' },
    });
  });

  it('fails closed when the list is empty', () => {
    expect(selectLatestReference([])).toEqual({
      ok: false,
      code: 'REFERENCES_UNREADABLE',
      message: expect.any(String),
    });
  });

  it('fails closed when no entry has a parseable month', () => {
    const entries = [
      { code: '340', month: 'n/a' },
      { code: '339', month: '' },
    ];
    expect(selectLatestReference(entries)).toEqual({
      ok: false,
      code: 'REFERENCES_UNREADABLE',
      message: expect.any(String),
    });
  });

  it('fails closed when the latest month appears under two codes', () => {
    const duplicated = [
      { code: '339', month: 'novembro/2026' },
      { code: '340', month: 'dezembro/2026' },
      { code: '341', month: 'dezembro de 2026' },
    ];
    expect(selectLatestReference(duplicated)).toEqual({
      ok: false,
      code: 'REFERENCES_UNREADABLE',
      message: expect.any(String),
    });
  });
});
