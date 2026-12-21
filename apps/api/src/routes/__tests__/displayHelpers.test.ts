import { describe, it, expect } from 'vitest';
import { formatSeasonLabel, ordinal, teamCode } from '@footyprophet/shared';

describe('ordinal', () => {
  it('handles st/nd/rd/th including the 11–13 exceptions', () => {
    expect([1, 2, 3, 4, 10, 11, 12, 13, 14, 20, 21, 22, 23].map(ordinal)).toEqual([
      '1st', '2nd', '3rd', '4th', '10th', '11th', '12th', '13th', '14th', '20th', '21st', '22nd', '23rd',
    ]);
    expect(ordinal(111)).toBe('111th');
  });
});

describe('teamCode', () => {
  it('uses tla when present', () => {
    expect(teamCode({ tla: 'INT', shortName: 'Inter' })).toBe('INT');
  });
  it('falls back to the first three letters of the short name, uppercased', () => {
    expect(teamCode({ tla: null, shortName: 'Fiorentina' })).toBe('FIO');
  });
});

describe('formatSeasonLabel', () => {
  it('formats start year as YYYY/YY, including the century rollover', () => {
    expect(formatSeasonLabel(2026)).toBe('2026/27');
    expect(formatSeasonLabel(2099)).toBe('2099/00');
  });
});
