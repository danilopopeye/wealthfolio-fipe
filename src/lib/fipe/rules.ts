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

/** The entry of /references whose month is the latest, by calendar and never by code. */
export function selectLatestReference(entries: ReferenceEntry[]): Reference | undefined {
  let latest: Reference | undefined;
  for (const entry of entries) {
    const yearMonth = parsePtMonth(entry.month);
    if (!yearMonth) continue;
    if (latest && (yearMonth.year < latest.year || (yearMonth.year === latest.year && yearMonth.month <= latest.month))) {
      continue;
    }
    latest = { ...yearMonth, code: entry.code, key: referenceKey(yearMonth) };
  }
  return latest;
}
