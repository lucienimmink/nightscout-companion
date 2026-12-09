import { describe, expect, it } from 'vitest';
import { formatDelta, formatGlucose, mgDlToMmol, mmolToMgDl } from '../src/units.ts';

describe('unit conversion', () => {
  it('converts mg/dL to mmol/L with one decimal like Nightscout', () => {
    expect(mgDlToMmol(100)).toBe(5.6);
    expect(mgDlToMmol(180)).toBe(10);
    expect(mgDlToMmol(70)).toBe(3.9);
    expect(mgDlToMmol(39)).toBe(2.2);
  });
  it('round-trips within rounding error', () => {
    for (let v = 40; v <= 400; v++) {
      expect(Math.abs(mmolToMgDl(mgDlToMmol(v)) - v)).toBeLessThanOrEqual(1);
    }
  });
  it('formats per unit', () => {
    expect(formatGlucose(180, 'mmol/L')).toBe('10.0');
    expect(formatGlucose(123.4, 'mg/dL')).toBe('123');
  });
  it('formats delta with explicit sign', () => {
    expect(formatDelta(5, 'mg/dL')).toBe('+5');
    expect(formatDelta(-9, 'mmol/L')).toBe('−0.5');
    expect(formatDelta(0, 'mg/dL')).toBe('±0');
  });
});
