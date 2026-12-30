import type { Quote } from '@wealthfolio/addon-sdk';
import { isRecord, isString } from '../guards';

export interface YearMonth {
  year: number;
  month: number; // 1 to 12
}

const MONTHS_BY_NAME: Record<string, number> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
};

/** Lowercases, strips accents and collapses every kind of whitespace (NBSP included). */
function normalizeLabel(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses a Brazilian Portuguese month label such as "dezembro/2026" (the
 * /references format) or "dezembro de 2026" (the price and history format)
 * into its year and month, or returns null when the text is not such a label.
 */
export function parsePtMonth(text: string): YearMonth | null {
  const match = /^([a-z]+)(?:\/| de )(\d{4})$/.exec(normalizeLabel(text));
  if (!match) return null;
  const month = MONTHS_BY_NAME[match[1]];
  if (month === undefined) return null;
  return { year: Number(match[2]), month };
}

export interface ReferenceEntry {
  code: string;
  month: string; // "dezembro/2026"
}

/** A monthly reference of the FIPE table. */
export interface Reference extends YearMonth {
  code: string; // opaque, with gaps and out of chronological order: never compare by it
  key: string; // "2026-12"
}

const referenceKey = ({ year, month }: YearMonth): string => `${year}-${String(month).padStart(2, '0')}`;

/** Codes a pure rule can fail with. The sync state reuses them verbatim. */
export type RuleFailureCode =
  | 'REFERENCES_UNREADABLE'
  | 'IDENTITY_MISMATCH'
  | 'REFERENCE_MISMATCH'
  | 'BAD_RESPONSE'
  | 'MISSING_PURCHASE_DATE';

export type RuleResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: RuleFailureCode; message: string };

const unreadableReferences = (reason: string): RuleResult<Reference> => ({
  ok: false,
  code: 'REFERENCES_UNREADABLE',
  message: `FIPE references are unreadable: ${reason}`,
});

/**
 * The entry of /references whose month is the latest, by calendar and never by
 * code. Fails closed when no entry can be trusted as the latest one.
 */
export function selectLatestReference(entries: ReferenceEntry[]): RuleResult<Reference> {
  let latest: Reference | undefined;
  let latestIsAmbiguous = false;
  for (const entry of entries) {
    const yearMonth = parsePtMonth(entry.month);
    if (!yearMonth) continue;
    if (!latest || isLater(yearMonth, latest)) {
      latest = { ...yearMonth, code: entry.code, key: referenceKey(yearMonth) };
      latestIsAmbiguous = false;
    } else if (isSameMonth(yearMonth, latest) && entry.code !== latest.code) {
      latestIsAmbiguous = true;
    }
  }
  if (!latest) {
    return unreadableReferences(entries.length === 0 ? 'the list is empty' : 'no entry has a parseable month');
  }
  if (latestIsAmbiguous) {
    return unreadableReferences(`month ${latest.key} appears under more than one code`);
  }
  return { ok: true, value: latest };
}

const isLater = (a: YearMonth, b: YearMonth): boolean =>
  a.year > b.year || (a.year === b.year && a.month > b.month);

const isSameMonth = (a: YearMonth, b: YearMonth): boolean => a.year === b.year && a.month === b.month;

/** How many months before the selected one the free FipeAPI plan still prices: the selected month and the two before it. */
export const FREE_HISTORY_MONTHS = 2;

/** The month a number of months before a reference. */
export function monthsBefore(reference: YearMonth, count: number): YearMonth {
  const index = reference.year * 12 + (reference.month - 1) - count;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/**
 * The references of the `FREE_HISTORY_MONTHS` months before the selected
 * one, nearest first. Each is found by its calendar month, never by position
 * in the list, which has gaps: a month missing from /references, or listed
 * under more than one code, yields nothing for that month.
 */
export function selectEarlierReferences(entries: ReferenceEntry[], selected: Reference): Reference[] {
  const references: Reference[] = [];
  for (let back = 1; back <= FREE_HISTORY_MONTHS; back += 1) {
    const yearMonth = monthsBefore(selected, back);
    const codes = new Set(
      entries.flatMap((entry) => {
        const parsed = parsePtMonth(entry.month);
        return parsed && isSameMonth(parsed, yearMonth) ? [entry.code] : [];
      }),
    );
    if (codes.size === 1) references.push({ ...yearMonth, code: [...codes][0], key: referenceKey(yearMonth) });
  }
  return references;
}

/**
 * Parses a Brazilian currency amount such as "R$ 17.199,00" into a number of
 * reais, or returns null. Strict on purpose: "R$" is optional, thousands are
 * grouped with dots and the cents are mandatory, so "17.199.00", "17,199.00"
 * and negative amounts are refused instead of guessed.
 */
export function parseBrl(text: string): number | null {
  const match = /^(?:r\$ ?)?(\d{1,3}(?:\.\d{3})*,\d{2})$/.exec(normalizeLabel(text));
  if (!match) return null;
  return Number(match[1].replace(/\./g, '').replace(',', '.'));
}

/** Trims and uppercases a FIPE code, or returns null unless it is six digits, a dash and one digit. */
export function normalizeFipeCode(text: string): string | null {
  const code = text.trim().toUpperCase();
  return /^\d{6}-\d$/.test(code) ? code : null;
}

/** One entry of GET /cars/{fipeCode}/years. */
export interface YearOption {
  code: string; // "1999-1"
  name: string; // "1999 Gasolina"
}

/** The /years option confirmed for a vehicle. */
export interface YearChoice {
  yearId: string; // "1999-1"
  fuelLabel: string; // "Gasolina"
}

export type YearResolution =
  | { kind: 'resolved'; choice: YearChoice }
  | { kind: 'ambiguous'; choices: YearChoice[] }
  | { kind: 'not_found'; availableYears: number[] };

/** The fuel label of a /years option: its name without the leading model year. */
export function fuelLabelOf(name: string): string {
  return name.replace(/^\d+\s+/, '').trim();
}

/** The model year the FIPE table gives a vehicle that has never been registered. */
export const ZERO_KM_YEAR = 32000;

const FIRST_MODEL_YEAR = 1900;
const LAST_MODEL_YEAR = 2100;

/**
 * The model year the user typed: a model year, or the zero km entry. Null for
 * anything else, so the sentinel reaches the lookup exactly as a year does.
 */
export function parseModelYear(input: string): number | null {
  const text = input.trim();
  if (!/^\d+$/.test(text)) return null;
  const year = Number(text);
  if (year === ZERO_KM_YEAR) return year;
  return year >= FIRST_MODEL_YEAR && year <= LAST_MODEL_YEAR ? year : null;
}

/** The model year of a /years code; ZERO_KM_YEAR is the zero km entry. */
export function modelYearOf(yearId: string): number {
  return Number(yearId.split('-')[0]);
}

/**
 * The /years options of a model year. A single match resolves the yearId;
 * several mean the user must pick the fuel; none lists the years that do
 * exist. The addon never picks the first option of an ambiguous year.
 */
export function resolveYearOptions(options: YearOption[], modelYear: number): YearResolution {
  const prefix = `${modelYear}-`;
  const matches = options.filter((option) => option.code.startsWith(prefix));
  const toChoice = ({ code, name }: YearOption): YearChoice => ({ yearId: code, fuelLabel: fuelLabelOf(name) });
  if (matches.length === 1) return { kind: 'resolved', choice: toChoice(matches[0]) };
  if (matches.length > 1) return { kind: 'ambiguous', choices: matches.map(toChoice) };
  const availableYears = [...new Set(options.map((option) => modelYearOf(option.code)))]
    .filter((year) => Number.isFinite(year))
    .sort((a, b) => a - b);
  return { kind: 'not_found', availableYears };
}

export type VehicleType = 'cars';

/** What the price response of one vehicle has to agree with. */
export interface PriceExpectation {
  vehicleType: VehicleType;
  fipeCode: string;
  yearId: string;
  fuelLabel: string;
}

/** The context a price response is validated in. */
export interface PriceContext extends PriceExpectation {
  reference: Reference;
  fetchedAt: string; // ISO instant of the request, audit only
}

/** The price of one vehicle at one FIPE reference, as read from the FipeAPI. */
export interface VehicleValuation {
  fipeCode: string;
  yearId: string;
  modelYear: number;
  fuel: string;
  price: number; // reais, for example 17199
  currency: 'BRL';
  referenceCode: string;
  referenceMonth: string; // original label
  referenceKey: string; // "2026-12"
  referenceDate: string; // "2026-12-01"
  fetchedAt: string;
}

/** vehicleType as the FipeAPI numbers it. */
const VEHICLE_TYPE_IDS: Record<VehicleType, number> = { cars: 1 };

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** The first day of a reference month, as a YYYY-MM-DD date. */
export const referenceDateOf = (reference: YearMonth): string => `${reference.year}-${pad2(reference.month)}-01`;

const ruleFailure = <T>(code: RuleFailureCode, message: string): RuleResult<T> => ({ ok: false, code, message });

/**
 * Validates a price response against the association and the selected
 * reference, and normalizes it into a valuation. A response about another
 * vehicle is a blocking identity mismatch; a price for another month is a
 * retryable reference mismatch; anything that is not the expected shape is a
 * retryable bad response.
 */
export function validatePriceResponse(body: unknown, context: PriceContext): RuleResult<VehicleValuation> {
  const { reference, fetchedAt } = context;
  if (!isRecord(body)) return ruleFailure('BAD_RESPONSE', 'the price response is not a JSON object');
  const { price, referenceMonth, codeFipe, modelYear, fuel } = body;
  if (!isString(price) || !isString(referenceMonth) || !isString(codeFipe) || typeof modelYear !== 'number' || !isString(fuel)) {
    return ruleFailure('BAD_RESPONSE', 'the price response lacks price, referenceMonth, codeFipe, modelYear or fuel');
  }
  const vehicleType = body.vehicleType;
  if (vehicleType !== undefined && vehicleType !== null && typeof vehicleType !== 'number') {
    return ruleFailure('BAD_RESPONSE', 'vehicleType is not a number');
  }
  if (
    codeFipe !== context.fipeCode ||
    modelYear !== modelYearOf(context.yearId) ||
    normalizeLabel(fuel) !== normalizeLabel(context.fuelLabel) ||
    (typeof vehicleType === 'number' && vehicleType !== VEHICLE_TYPE_IDS[context.vehicleType])
  ) {
    return ruleFailure(
      'IDENTITY_MISMATCH',
      `the price response describes ${codeFipe} ${modelYear} ${fuel} (vehicleType ${String(vehicleType)}), not the associated ${context.fipeCode} ${context.yearId} ${context.fuelLabel}`,
    );
  }
  const month = parsePtMonth(referenceMonth);
  if (!month) return ruleFailure('BAD_RESPONSE', `referenceMonth "${referenceMonth}" is not a month`);
  if (month.year !== reference.year || month.month !== reference.month) {
    return ruleFailure('REFERENCE_MISMATCH', `the price is for ${referenceMonth}, but the selected reference is ${reference.key}`);
  }
  const amount = parseBrl(price);
  if (amount === null) return ruleFailure('BAD_RESPONSE', `price "${price}" is not a BRL amount`);
  return {
    ok: true,
    value: {
      fipeCode: codeFipe,
      yearId: context.yearId,
      modelYear,
      fuel,
      price: amount,
      currency: 'BRL',
      referenceCode: reference.code,
      referenceMonth,
      referenceKey: reference.key,
      referenceDate: referenceDateOf(reference),
      fetchedAt,
    },
  };
}

export interface QuoteDates {
  referenceDate: string; // first day of the FIPE reference month
  quoteDate: string; // the day the quote is dated: never before the purchase
}

/**
 * The dates of one monthly quote. The reference date never moves; the quote
 * date is pushed to the purchase date when the vehicle was bought inside (or
 * after) the reference month, so the net worth never counts the vehicle before
 * it existed. Without a usable purchase date nothing is computed.
 */
export function computeQuoteDates(
  reference: Reference,
  purchaseDate: string | null | undefined,
): RuleResult<QuoteDates> {
  const referenceDate = referenceDateOf(reference);
  const purchaseDay = purchaseDate?.slice(0, 10) ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDay)) {
    return ruleFailure('MISSING_PURCHASE_DATE', `the asset has no usable purchase date (got ${JSON.stringify(purchaseDate ?? null)})`);
  }
  return { ok: true, value: { referenceDate, quoteDate: purchaseDay > referenceDate ? purchaseDay : referenceDate } };
}

/** Deterministic quote id: for MANUAL quotes the host regenerates the id and deletes whichever quote carries the one sent. */
export const quoteIdOf = (assetId: string, quoteDate: string): string => `${assetId}_${quoteDate}_MANUAL`;

/**
 * The quote the addon writes for one valuation: one MANUAL quote per reference
 * month, carrying no note. Nothing marks it as ours: a later run takes the
 * month as recorded by the quote sitting on that date (classifyQuoteOnDay).
 */
export function buildQuote(input: { assetId: string; valuation: VehicleValuation; quoteDate: string }): Quote {
  const { assetId, valuation, quoteDate } = input;
  const price = valuation.price;
  return {
    id: quoteIdOf(assetId, quoteDate),
    createdAt: valuation.fetchedAt,
    dataSource: 'MANUAL',
    timestamp: `${quoteDate}T12:00:00.000Z`, // noon UTC: the host convention for alternative assets
    assetId,
    open: price,
    high: price,
    low: price,
    close: price,
    adjclose: price,
    volume: 0,
    currency: 'BRL',
    notes: null,
  };
}

/** What the history holds on a quote date: nothing, the purchase valuation, or a quote that is simply there. */
export type QuoteOnDay = 'none' | 'purchase' | 'existing';

/** The purchase of the vehicle, as the holding carries it: the day and the price, either may be absent. */
export interface Purchase {
  date: string | null | undefined; // YYYY-MM-DD
  price: string | null | undefined;
}

const quoteDay = (quote: Quote): string => quote.timestamp.slice(0, 10);
const HALF_CENT = 0.005;

/**
 * What sits on `quoteDate`, by the UTC calendar day of the timestamps. The
 * host keeps no owner on a quote, so the addon writes over nothing it finds.
 * It only names the purchase valuation, which the host dates on the purchase
 * day at the purchase price, because that is the one case worth explaining:
 * the month of a purchase made after the first day gets no FIPE quote.
 */
export function classifyQuoteOnDay(
  history: Quote[],
  quoteDate: string,
  purchase: Purchase = { date: null, price: null },
): QuoteOnDay {
  const onDay = history.filter((quote) => quoteDay(quote) === quoteDate);
  if (onDay.length === 0) return 'none';
  const price = purchase.price?.trim() ? Number(purchase.price) : Number.NaN;
  if (quoteDate === purchase.date?.slice(0, 10) && onDay.some((quote) => Math.abs(quote.close - price) < HALF_CENT)) {
    return 'purchase';
  }
  return 'existing';
}
