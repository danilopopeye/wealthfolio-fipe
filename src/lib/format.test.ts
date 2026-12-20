import { describe, expect, it } from 'bun:test';
import { formatDay, formatInstant, formatMonth } from './format';

describe('format', () => {
  it('formats a reference month the way the FIPE table names it', () => {
    expect(formatMonth('2026-12', 'pt')).toBe('dezembro de 2026');
    expect(formatMonth('2026-12', 'en')).toBe('December 2026');
  });

  it('formats a quote date as a calendar day, whatever the machine time zone', () => {
    expect(formatDay('2026-12-01', 'pt')).toBe('1 de dez. de 2026');
    expect(formatDay('2026-12-01', 'en')).toBe('Dec 1, 2026');
  });

  it('formats an instant in the local time of the user', () => {
    expect(formatInstant('2026-12-20T15:00:00.000Z', 'pt')).toContain('2026');
    expect(formatInstant('2026-12-20T15:00:00.000Z', 'en')).toContain('2026');
  });
});
