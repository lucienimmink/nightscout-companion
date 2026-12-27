import { describe, expect, it } from 'vitest';
import { BatteryHistory } from '../src/nightscout/battery.ts';

const NOW = Date.parse('2026-06-01T12:00:00.000Z');
const HOUR = 3600_000;
const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString();
const doc = (hours: number, percent: number, device = 'pump') => ({
  device,
  created_at: ago(hours),
  pump: { battery: { percent } },
});
const estimate = (...docs: unknown[]) => {
  const history = new BatteryHistory();
  history.add(docs, NOW);
  const at = history.emptyAt();
  return at === null ? null : Math.round((Date.parse(at) - NOW) / HOUR);
};

describe('BatteryHistory', () => {
  it('estimates the time left from the use so far, counted from the newest value', () => {
    // 1% per hour, last heard of 2 hours ago with 50% left.
    expect(estimate(doc(2, 50), doc(8, 56), doc(14, 62), doc(20, 68))).toBe(48);
  });

  it('leaves out charging, but keeps the use before it', () => {
    expect(
      estimate(doc(0, 90), doc(6, 96), doc(12, 40), doc(18, 46), doc(24, 52), doc(30, 58)),
    ).toBe(90);
  });

  it('does not take slow charging, reported every few minutes, for noise', () => {
    const use = [doc(20, 40), doc(26, 46), doc(32, 52)];
    const charging = Array.from({ length: 50 }, (_, i) => doc(19 - i / 20, 41 + i));
    expect(estimate(...use, ...charging, doc(10, 83.45), doc(4, 77.45))).toBe(73);
  });

  it('takes a small rise for noise', () => {
    expect(estimate(doc(0, 50), doc(6, 57), doc(12, 56), doc(18, 68))).toBe(50);
  });

  it('gives no estimate when too little is known', () => {
    expect(estimate()).toBeNull();
    expect(estimate(doc(0, 50))).toBeNull();
    expect(estimate(doc(0, 50), doc(5, 60))).toBeNull(); // too short
    expect(estimate(doc(0, 50), doc(10, 51), doc(20, 52))).toBeNull(); // hardly any use
    expect(estimate(doc(0, 50), doc(20, 70))).toBeNull(); // may have been charged in between
    expect(
      estimate({ created_at: ago(0), pump: { battery: { voltage: 1.4 } } }, { uploaderBattery: 5 }),
    ).toBeNull();
  });

  it('does not mix uploaders, and moves on when one stops', () => {
    const history = new BatteryHistory();
    history.add([doc(0, 50, 'a'), doc(6, 90, 'b'), doc(12, 95, 'b')], NOW);
    expect(history.emptyAt()).toBeNull();
    expect(history.missingSlots()[0]).toMatchObject({ device: 'a', toMs: NOW });
    history.add([doc(-2, 80, 'b')], NOW + 2 * HOUR);
    expect(history.missingSlots()[0]).toMatchObject({ device: 'b', toMs: NOW + 2 * HOUR });
  });

  it('looks up a week, a day per step', () => {
    const history = new BatteryHistory();
    expect(history.missingSlots()).toEqual([]);
    history.add([doc(0, 50)], NOW);
    let steps = 0;
    for (; history.missingSlots().length > 0; steps++) history.slotsDone();
    expect(steps).toBe(7);
  });
});
