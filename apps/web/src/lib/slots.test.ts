import { describe, expect, it } from 'vitest';
import { averageBySlot, lowEvents, lowEventsBySlot, periodMean, slotOf } from './slots.ts';

/** Local midnight, so slots line up whatever the test machine's time zone. */
const MIDNIGHT = new Date(2026, 0, 5, 0, 0, 0, 0).getTime();
const DAY = 86_400_000;
const at = (minute: number, valueMgDl: number) => ({
  timestamp: new Date(MIDNIGHT + minute * 60_000).toISOString(),
  valueMgDl,
});
/** One reading every 5 minutes from `startMinute`, one value per reading. */
const series = (startMinute: number, values: number[]) =>
  values.map((v, i) => at(startMinute + i * 5, v));

describe('slotOf', () => {
  it('maps local time to 3-hour slots', () => {
    expect(slotOf(MIDNIGHT)).toBe(0);
    expect(slotOf(MIDNIGHT + 179 * 60_000)).toBe(0);
    expect(slotOf(MIDNIGHT + 180 * 60_000)).toBe(1);
    expect(slotOf(MIDNIGHT + 23.9 * 3_600_000)).toBe(7);
  });
});

describe('lowEvents', () => {
  it('counts 15 minutes or more below the limit as an event', () => {
    // 02:00: 15 minutes low (3 low readings, then back in range).
    const readings = series(120, [100, 65, 62, 66, 90, 100]);
    const events = lowEvents(readings, 70, MIDNIGHT, MIDNIGHT + DAY);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ minMgDl: 62 });
    expect(events[0]!.endMs - events[0]!.startMs).toBe(15 * 60_000);
  });

  it('ignores dips shorter than 15 minutes', () => {
    const readings = series(120, [100, 65, 66, 90, 100]);
    expect(lowEvents(readings, 70, MIDNIGHT, MIDNIGHT + DAY)).toEqual([]);
  });

  it('merges lows separated by less than 15 minutes of recovery', () => {
    const readings = series(120, [65, 64, 63, 75, 76, 62, 61, 60, 90, 95, 100, 100]);
    const events = lowEvents(readings, 70, MIDNIGHT, MIDNIGHT + DAY);
    expect(events).toHaveLength(1);
    expect(events[0]!.minMgDl).toBe(60);
  });

  it('keeps lows apart after 15 minutes or more in range', () => {
    const readings = series(120, [65, 64, 63, 62, 80, 80, 80, 80, 61, 60, 59, 58, 90]);
    expect(lowEvents(readings, 70, MIDNIGHT, MIDNIGHT + DAY)).toHaveLength(2);
  });

  it('does not bridge a gap in the data', () => {
    const readings = [at(120, 65), at(125, 64), at(160, 63), at(165, 62)];
    expect(lowEvents(readings, 70, MIDNIGHT, MIDNIGHT + DAY)).toEqual([]);
  });

  it('counts events per slot by their start, and urgent ones separately', () => {
    const readings = [
      ...series(120, [65, 64, 63, 62, 90]), // 02:00, slot 0
      ...series(14 * 60, [60, 50, 52, 60, 90]), // 14:00, slot 4, below 54
    ];
    const slots = lowEventsBySlot(lowEvents(readings, 70, MIDNIGHT, MIDNIGHT + DAY), 54);
    expect(slots).toHaveLength(8);
    expect(slots[0]).toEqual({ events: 1, urgent: 0 });
    expect(slots[4]).toEqual({ events: 1, urgent: 1 });
    expect(slots.reduce((a, s) => a + s.events, 0)).toBe(2);
  });
});

describe('averageBySlot', () => {
  it('averages the readings in each slot, leaving slots with too few empty', () => {
    const readings = [...series(60, [100, 110, 120, 130, 140]), ...series(7 * 60, [200, 200])];
    const slots = averageBySlot(readings, MIDNIGHT, MIDNIGHT + DAY);
    expect(slots[0]).toEqual({ meanMgDl: 120, count: 5 });
    expect(slots[2]).toBeNull();
    expect(slots[1]).toBeNull();
  });
});

describe('periodMean', () => {
  it('averages the readings in the period only', () => {
    const readings = series(60, [100, 120, 140]);
    expect(periodMean(readings, MIDNIGHT, MIDNIGHT + DAY)).toBe(120);
    expect(periodMean(readings, MIDNIGHT + 66 * 60_000, MIDNIGHT + DAY)).toBe(140);
    expect(periodMean([], MIDNIGHT, MIDNIGHT + DAY)).toBeNull();
  });
});
