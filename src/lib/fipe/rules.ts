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
export type RuleFailureCode = 'REFERENCES_UNREADABLE';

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

/** The model year of a /years code; 32000 is the zero km entry. */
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
