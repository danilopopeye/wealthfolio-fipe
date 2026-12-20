/** Dates and months the way the user reads them. */

const NOON_UTC = 'T12:00:00.000Z';

/** A reference month such as "2026-12", named in full: "dezembro de 2026". */
export const formatMonth = (key: string, locale: string): string => {
  const [year, month] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
};

/** A calendar day such as "2026-12-01", independent of the machine's time zone. */
export const formatDay = (day: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}${NOON_UTC}`));

/** An ISO instant, in the local time of the user. */
export const formatInstant = (instant: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(instant));
