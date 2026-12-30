import type { Quote } from '@wealthfolio/addon-sdk';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildQuote,
  classifyQuoteOnDay,
  computeQuoteDates,
  fuelLabelOf,
  modelYearOf,
  normalizeFipeCode,
  parseBrl,
  parseModelYear,
  parsePtMonth,
  resolveYearOptions,
  selectEarlierReferences,
  selectLatestReference,
  type Reference,
  type ReferenceEntry,
  validatePriceResponse,
  type VehicleValuation,
  type YearOption,
} from './rules';

const SAMPLES_DIR = join(import.meta.dirname, '..', '..', '..', 'docs', 'samples', 'fipe');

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


/** A valuation in the shape validatePriceResponse produces for the December 2026 Corsa sample. */
const VALUATION: VehicleValuation = {
  fipeCode: '004278-1',
  yearId: '2006-1',
  modelYear: 2006,
  fuel: 'Gasolina',
  price: 17199,
  currency: 'BRL',
  referenceCode: '340',
  referenceMonth: 'dezembro de 2026',
  referenceKey: '2026-12',
  referenceDate: '2026-12-01',
  fetchedAt: '2026-12-19T22:07:00Z',
};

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
    expect(labels).toHaveLength(339);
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
    expect(prices).toHaveLength(27);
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

describe('parseModelYear', () => {
  it('accepts a model year, with the whitespace the user may leave around it', () => {
    expect(parseModelYear('2014')).toBe(2014);
    expect(parseModelYear(' 2027 ')).toBe(2027);
    expect(parseModelYear('1900')).toBe(1900);
    expect(parseModelYear('2100')).toBe(2100);
  });

  it('accepts the zero km entry the help text tells the user to type', () => {
    expect(parseModelYear('32000')).toBe(32000);
  });

  it('rejects anything that is not a model year or the zero km entry', () => {
    expect(parseModelYear('')).toBeNull();
    expect(parseModelYear('abc')).toBeNull();
    expect(parseModelYear('2014.5')).toBeNull();
    expect(parseModelYear('1899')).toBeNull();
    expect(parseModelYear('2101')).toBeNull();
    expect(parseModelYear('32001')).toBeNull();
    expect(parseModelYear('004278-1')).toBeNull();
  });
});

describe('validatePriceResponse', () => {
  const fetchedAt = '2026-12-19T22:07:00Z';
  const december: Reference = { code: '340', year: 2026, month: 12, key: '2026-12' };
  const november: Reference = { code: '339', year: 2026, month: 11, key: '2026-11' };
  const corsa = { vehicleType: 'cars', fipeCode: '004278-1', yearId: '2006-1', fuelLabel: 'Gasolina' } as const;
  const corsaDecember = () => readSample('cars-004278-1-years-2006-1.json') as Record<string, unknown>;
  const corsaAt = (body: unknown, reference: Reference = december) =>
    validatePriceResponse(body, { ...corsa, reference, fetchedAt });

  it('accepts the price of the selected reference and normalizes it into a valuation', () => {
    expect(corsaAt(corsaDecember())).toEqual({
      ok: true,
      value: {
        fipeCode: '004278-1',
        yearId: '2006-1',
        modelYear: 2006,
        fuel: 'Gasolina',
        price: 17199,
        currency: 'BRL',
        referenceCode: '340',
        referenceMonth: 'dezembro de 2026',
        referenceKey: '2026-12',
        referenceDate: '2026-12-01',
        fetchedAt,
      },
    });
  });

  it('is a retryable mismatch when the price is for another month than the selected reference', () => {
    const novemberPrice = readSample('cars-004278-1-years-2006-1-reference-339.json');
    expect(corsaAt(novemberPrice)).toEqual({ ok: false, code: 'REFERENCE_MISMATCH', message: expect.any(String) });
    expect(corsaAt(novemberPrice, november).ok).toBe(true);
  });

  it('is a blocking mismatch when the response describes another vehicle than the association', () => {
    const mismatches = [
      { ...corsaDecember(), codeFipe: '005078-4' },
      { ...corsaDecember(), modelYear: 2005 },
      { ...corsaDecember(), fuel: 'Álcool' },
      { ...corsaDecember(), vehicleType: 2 },
    ];
    for (const body of mismatches) {
      expect(corsaAt(body)).toEqual({ ok: false, code: 'IDENTITY_MISMATCH', message: expect.any(String) });
    }
  });

  it('compares the fuel without accents or case', () => {
    const alcohol = readSample('cars-005078-4-years-1999-2.json');
    const expectAlcohol = { vehicleType: 'cars', fipeCode: '005078-4', yearId: '1999-2', fuelLabel: 'Alcool' } as const;
    expect(validatePriceResponse(alcohol, { ...expectAlcohol, reference: december, fetchedAt }).ok).toBe(true);
    expect(corsaAt({ ...corsaDecember(), fuel: 'GASOLINA' }).ok).toBe(true);
  });

  it('is a retryable bad response when the body is not what the price endpoint returns', () => {
    const html = readFileSync(join(SAMPLES_DIR, '..', 'fipe-official', 'error-404-html-post-with-empty-form.html'), 'utf8');
    const bad = [
      null,
      html,
      [],
      { ...corsaDecember(), price: undefined },
      { ...corsaDecember(), price: 17199 },
      { ...corsaDecember(), price: '17.199.00' },
      { ...corsaDecember(), referenceMonth: undefined },
      { ...corsaDecember(), referenceMonth: 'n/a' },
      { ...corsaDecember(), modelYear: '2006' },
      { ...corsaDecember(), vehicleType: '1' },
    ];
    for (const body of bad) {
      expect(corsaAt(body)).toEqual({ ok: false, code: 'BAD_RESPONSE', message: expect.any(String) });
    }
  });
});

describe('computeQuoteDates', () => {
  const december: Reference = { code: '340', year: 2026, month: 12, key: '2026-12' };

  it('dates the quote on the first day of the reference month', () => {
    expect(computeQuoteDates(december, '2020-03-10')).toEqual({
      ok: true,
      value: { referenceDate: '2026-12-01', quoteDate: '2026-12-01' },
    });
  });

  it('never dates a quote before the purchase', () => {
    expect(computeQuoteDates(december, '2026-12-15')).toEqual({
      ok: true,
      value: { referenceDate: '2026-12-01', quoteDate: '2026-12-15' },
    });
    expect(computeQuoteDates(december, '2026-12-01')).toEqual({
      ok: true,
      value: { referenceDate: '2026-12-01', quoteDate: '2026-12-01' },
    });
    expect(computeQuoteDates(december, '2027-01-05T00:00:00.000Z')).toEqual({
      ok: true,
      value: { referenceDate: '2026-12-01', quoteDate: '2027-01-05' },
    });
  });

  it('refuses to compute without a usable purchase date', () => {
    for (const purchaseDate of [null, undefined, '', 'n/a', '2026-12']) {
      expect(computeQuoteDates(december, purchaseDate)).toEqual({
        ok: false,
        code: 'MISSING_PURCHASE_DATE',
        message: expect.any(String),
      });
    }
  });
});

describe('buildQuote', () => {
  it('builds the manual quote of a valuation, dated at noon UTC and carrying no note', () => {
    expect(buildQuote({ assetId: 'asset-1', valuation: VALUATION, quoteDate: '2026-12-01' })).toEqual({
      id: 'asset-1_2026-12-01_MANUAL',
      createdAt: '2026-12-19T22:07:00Z',
      dataSource: 'MANUAL',
      timestamp: '2026-12-01T12:00:00.000Z',
      assetId: 'asset-1',
      open: 17199,
      high: 17199,
      low: 17199,
      close: 17199,
      adjclose: 17199,
      volume: 0,
      currency: 'BRL',
      notes: null,
    });
  });

  it('gives the quote a deterministic id derived from the asset and the day', () => {
    expect(buildQuote({ assetId: 'asset-1', valuation: VALUATION, quoteDate: '2026-12-15' }).id).toBe(
      'asset-1_2026-12-15_MANUAL',
    );
  });
});

/** A quote in the shape the host returns from quotes.getHistory. */
const hostQuote = (overrides: Partial<Quote> & Pick<Quote, 'timestamp'>): Quote => ({
  id: `q-${overrides.timestamp}`,
  createdAt: '2026-12-19T22:07:00Z',
  dataSource: 'MANUAL',
  assetId: 'asset-1',
  open: 1,
  high: 1,
  low: 1,
  close: 1,
  adjclose: 1,
  volume: 0,
  currency: 'BRL',
  notes: null,
  ...overrides,
});

describe('classifyQuoteOnDay', () => {
  const decemberFirst = '2026-12-01';
  const onDay = (timestamp: string, close = 1): Quote =>
    hostQuote({ timestamp, open: close, high: close, low: close, close, adjclose: close });
  const boughtOnDecember15 = { date: '2026-12-15', price: '14000.00' };

  it('is none when no quote is dated that day', () => {
    expect(classifyQuoteOnDay([], decemberFirst)).toBe('none');
    expect(classifyQuoteOnDay([onDay('2026-11-01T12:00:00.000Z'), onDay('2026-12-02T12:00:00.000Z')], decemberFirst)).toBe(
      'none',
    );
  });

  it('is existing for any quote dated that day, whatever wrote it', () => {
    // The host keeps no owner on a quote: the addon cannot tell its own from one typed by the user.
    expect(classifyQuoteOnDay([onDay('2026-12-01T12:00:00.000Z')], decemberFirst)).toBe('existing');
    expect(
      classifyQuoteOnDay(
        [onDay('2026-12-01T12:00:00.000Z'), hostQuote({ timestamp: '2026-12-01T08:00:00.000Z', notes: 'Manual valuation' })],
        decemberFirst,
      ),
    ).toBe('existing');
  });

  it('is purchase for the quote the host dated on the purchase day, at the purchase price', () => {
    expect(classifyQuoteOnDay([onDay('2026-12-15T12:00:00.000Z', 14000)], '2026-12-15', boughtOnDecember15)).toBe(
      'purchase',
    );
  });

  it('is existing when the quote on the purchase day is not at the purchase price', () => {
    // A FIPE quote of this addon, or a current value typed on the purchase day.
    expect(classifyQuoteOnDay([onDay('2026-12-15T12:00:00.000Z', 17199)], '2026-12-15', boughtOnDecember15)).toBe(
      'existing',
    );
  });

  it('is existing on any other day, even at the purchase price', () => {
    expect(classifyQuoteOnDay([onDay('2026-12-14T12:00:00.000Z', 14000)], '2026-12-14', boughtOnDecember15)).toBe(
      'existing',
    );
  });

  it('is existing without a purchase price to compare with', () => {
    const onThePurchaseDay = [onDay('2026-12-15T12:00:00.000Z', 14000)];
    expect(classifyQuoteOnDay(onThePurchaseDay, '2026-12-15', { date: '2026-12-15', price: null })).toBe('existing');
    expect(classifyQuoteOnDay(onThePurchaseDay, '2026-12-15')).toBe('existing');
  });

  it('compares the UTC calendar day of the timestamp', () => {
    expect(classifyQuoteOnDay([onDay('2026-12-01T23:59:59.000Z')], decemberFirst)).toBe('existing');
    expect(classifyQuoteOnDay([onDay('2026-12-02T00:00:00.000Z')], decemberFirst)).toBe('none');
  });
});

describe('selectEarlierReferences', () => {
  const december: Reference = { code: '340', year: 2026, month: 12, key: '2026-12' };
  const november: Reference = { code: '339', year: 2026, month: 11, key: '2026-11' };
  const october: Reference = { code: '338', year: 2026, month: 10, key: '2026-10' };

  it('picks the two calendar months before the selected one, nearest first, from the captured list', () => {
    expect(selectEarlierReferences(REFERENCES, december)).toEqual([november, october]);
  });

  it('crosses a year boundary', () => {
    const january: Reference = { code: '341', year: 2027, month: 1, key: '2027-01' };
    expect(selectEarlierReferences(REFERENCES, january)).toEqual([december, november]);
  });

  it('goes by calendar month, never by position in the list or by code', () => {
    // In the captured list 274 (September 2021) comes after 278 (October 2021), and the codes have gaps.
    const october2021: Reference = { code: '278', year: 2021, month: 10, key: '2021-10' };
    expect(selectEarlierReferences(REFERENCES, october2021).map((reference) => reference.key)).toEqual([
      '2021-09',
      '2021-08',
    ]);
  });

  it('leaves out a month missing from the list', () => {
    const withoutNovember = REFERENCES.filter((entry) => entry.month !== 'novembro/2026');
    expect(selectEarlierReferences(withoutNovember, december)).toEqual([october]);
  });

  it('leaves out a month listed under two codes', () => {
    const twice = [{ code: '9', month: 'novembro/2026' }, ...REFERENCES];
    expect(selectEarlierReferences(twice, december)).toEqual([october]);
  });
});
