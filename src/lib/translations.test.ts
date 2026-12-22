import { describe, expect, it } from 'vitest';
import { BUNDLED_LANGUAGE, TRANSLATIONS, translate } from './translations';

const keysOf = (bundle: Record<string, unknown>, prefix = ''): string[] =>
  Object.entries(bundle).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : keysOf(value as Record<string, unknown>, `${prefix}${key}.`),
  );

describe('translations', () => {
  it('gives every language the same keys', () => {
    const english = keysOf(TRANSLATIONS.en);
    const portuguese = keysOf(TRANSLATIONS.pt);
    expect(portuguese.sort()).toEqual(english.sort());
    expect(english.length).toBeGreaterThan(40);
  });

  it('interpolates the options of a message', () => {
    const message = translate(BUNDLED_LANGUAGE, 'skipped.MANUAL_QUOTE_PRESERVED', {
      month: 'dezembro de 2026',
      date: '1 de dez. de 2026',
    });
    expect(message).toContain('dezembro de 2026');
    expect(message).toContain('1 de dez. de 2026');
    expect(message).not.toContain('{{');
  });

  it('returns the key itself when there is no message for it', () => {
    expect(translate(BUNDLED_LANGUAGE, 'no.such.key')).toBe('no.such.key');
  });

  it('names every sync error code', () => {
    const codes = [
      'ASSET_MISSING',
      'ASSET_NOT_VEHICLE',
      'ASSET_NOT_BRL',
      'MISSING_PURCHASE_DATE',
      'FIPE_CODE_NOT_FOUND',
      'PRICE_NOT_FOUND',
      'IDENTITY_MISMATCH',
      'BAD_REQUEST',
      'UNEXPECTED_STATUS',
      'HOST_NOT_APPROVED',
      'REFERENCES_UNREADABLE',
      'NETWORK_ERROR',
      'BAD_RESPONSE',
      'HTTP_5XX',
      'REFERENCE_MISMATCH',
      'HOST_API_ERROR',
      'RATE_LIMITED',
    ];
    for (const code of codes) {
      expect(translate(BUNDLED_LANGUAGE, `error.${code}`)).not.toBe(`error.${code}`);
    }
  });

  it('names the settings section as the host does', () => {
    // Wealthfolio 3.14.0 labels the page "Addons" in English and "Extensões" in Portuguese.
    expect(translate('en', 'action.settings')).toBe('Open Settings → Addons');
    expect(translate('pt', 'action.settings')).toBe('Abrir Configurações → Extensões');
    expect(translate('pt', 'error.HOST_NOT_APPROVED', { host: 'fipe.parallelum.com.br' })).toContain(
      'Aprove em Configurações → Extensões',
    );
  });
});
