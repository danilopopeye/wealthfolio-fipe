import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'bun:test';
import {
  fuelLabelOf,
  modelYearOf,
  normalizeFipeCode,
  parseBrl,
  parsePtMonth,
  resolveYearOptions,
  selectLatestReference,
  type ReferenceEntry,
  type YearOption,
} from './rules';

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

/** Every price string of the captured FipeAPI payloads: price responses and history entries. */
function readSamplePrices(): string[] {
  const prices: string[] = [];
  for (const payload of readSamples()) {
    if (!isRecord(payload)) continue;
    if (isString(payload.price)) prices.push(payload.price);
    if (Array.isArray(payload.priceHistory)) {
      prices.push(...payload.priceHistory.map((entry) => (isRecord(entry) ? entry.price : undefined)).filter(isString));
    }
  }
  return prices;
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

describe('parseBrl', () => {

  it('parses "R$ 17.199,00" into 17199', () => {
    expect(parseBrl('R$ 17.199,00')).toBe(17199);
  });

  it('accepts a missing "R$", no space after it, and non-breaking spaces', () => {
    expect(parseBrl('R$17.199,00')).toBe(17199);
    expect(parseBrl('R$\u00A017.199,00')).toBe(17199);
    expect(parseBrl('17.199,00')).toBe(17199);
    expect(parseBrl('R$ 800,00')).toBe(800);
  });

  it('rejects empty, negative and ambiguous amounts', () => {
    const rejected = [
      '',
      '17.199.00',
      '17,199.00',
      '-17.199,00',
      'R$ -17.199,00',
      '1800,00',
      '17.199,0',
      '17.199,000',
      '1.2345,00',
      'R$ 17.199',
      'abc',
      'R$ 17.199,00 extra',
    ];
    expect(rejected.map(parseBrl)).toEqual(rejected.map(() => null));
  });

  it('parses every price of the captured FipeAPI samples', () => {
    const prices = readSamplePrices();
    expect(prices).toHaveLength(26);
    expect(prices.filter((price) => parseBrl(price) === null)).toEqual([]);
    expect(parseBrl('R$ 116.336,00')).toBe(116336);
  });
});

describe('normalizeFipeCode', () => {
  it('trims and uppercases a valid code', () => {
    expect(normalizeFipeCode(' 005078-4 ')).toBe('005078-4');
    expect(normalizeFipeCode('004278-1')).toBe('004278-1');
  });

  it('rejects anything that is not six digits, a dash and one digit', () => {
    const rejected = ['0042781', 'abc', '004278-10', '004278', '', '004278-a', '00427-81'];
    expect(rejected.map(normalizeFipeCode)).toEqual(rejected.map(() => null));
  });
});

describe('resolveYearOptions', () => {
  const yearsOf = (name: string) => readSample(name) as YearOption[];

  it('resolves a model year that has a single option', () => {
    expect(resolveYearOptions(yearsOf('cars-004278-1-years.json'), 2006)).toEqual({
      kind: 'resolved',
      choice: { yearId: '2006-1', fuelLabel: 'Gasolina' },
    });
  });

  it('reports every option of an ambiguous model year instead of picking one', () => {
    expect(resolveYearOptions(yearsOf('cars-005078-4-years.json'), 1999)).toEqual({
      kind: 'ambiguous',
      choices: [
        { yearId: '1999-1', fuelLabel: 'Gasolina' },
        { yearId: '1999-2', fuelLabel: 'Álcool' },
      ],
    });
  });

  it('lists the existing years when the model year does not exist', () => {
    expect(resolveYearOptions(yearsOf('cars-004278-1-years.json'), 2014)).toEqual({
      kind: 'not_found',
      availableYears: [2005, 2006],
    });
    expect(resolveYearOptions(yearsOf('cars-brands-21-models-505-years.json'), 2012)).toEqual({
      kind: 'not_found',
      availableYears: [2003, 2004, 2005, 2006, 2007, 2008, 2009, 2014, 2015, 2016],
    });
  });
});

describe('fuelLabelOf', () => {
  it('strips the leading model year from a /years name', () => {
    expect(fuelLabelOf('1999 Gasolina')).toBe('Gasolina');
    expect(fuelLabelOf('2018 Flex')).toBe('Flex');
  });
});

describe('modelYearOf', () => {
  it('reads the model year from a yearId, where 32000 is the zero km entry', () => {
    expect(modelYearOf('2006-1')).toBe(2006);
    expect(modelYearOf('32000-5')).toBe(32000);
  });
});
