import { describe, expect, it } from 'vitest';
import type { PumpStatus } from '@nsc/contracts/client';
import {
  batteryLeft,
  currentPump,
  daysAndHours,
  hasPumpInfo,
  isAging,
  latestPumpData,
} from './pump.ts';

const NOW = Date.parse('2026-06-01T12:00:00.000Z');
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const status = (min: number): PumpStatus => ({
  pump: { at: ago(min), suspended: true, reservoirUnits: 80 },
  iob: { units: 1, at: ago(min) },
  cob: { grams: 10, at: ago(min) },
  pumpDataAt: null,
  insulinChangedAt: null,
  siteChangedAt: null,
  sensorChangedAt: null,
});

describe('currentPump', () => {
  it('keeps recent values', () => {
    expect(currentPump(status(20), NOW)).toEqual(status(20));
  });
  it('drops IOB, COB and suspended when old, but keeps the reservoir', () => {
    expect(currentPump(status(31), NOW)).toMatchObject({
      iob: null,
      cob: null,
      pump: { suspended: false, reservoirUnits: 80 },
    });
  });
});

it('hasPumpInfo is false without anything to show', () => {
  expect(hasPumpInfo(null, NOW)).toBe(false);
  expect(hasPumpInfo({ ...status(31), pump: null }, NOW)).toBe(false);
  expect(hasPumpInfo({ ...status(31), pump: null, siteChangedAt: ago(9000) }, NOW)).toBe(true);
});

it('latestPumpData is the newer of the status and an uploaded event', () => {
  expect(latestPumpData({ ...status(20), pumpDataAt: ago(300) })).toBe(ago(20));
  expect(latestPumpData({ ...status(600), pumpDataAt: ago(300) })).toBe(ago(300));
  expect(latestPumpData({ ...status(20), pump: null, pumpDataAt: ago(300) })).toBe(ago(300));
  expect(latestPumpData({ ...status(20), pump: null })).toBeNull();
});

it('batteryLeft counts down to the estimate, and is null once it has passed', () => {
  const left = (min: number) =>
    batteryLeft({ ...status(1), pump: { ...status(1).pump!, batteryEmptyAt: ago(-min) } }, NOW);
  expect(left(53 * 60 + 5)).toEqual({ days: 2, hours: 5 });
  expect(left(59)).toBeNull();
  expect(left(-300)).toBeNull();
  expect(batteryLeft(status(1), NOW)).toBeNull();
});

it('ages', () => {
  expect(isAging(ago(10), NOW)).toBe(false);
  expect(isAging(ago(16), NOW)).toBe(true);
  expect(daysAndHours(ago(30 * 60 + 5), NOW)).toEqual({ days: 1, hours: 6 });
  expect(daysAndHours(ago(-5), NOW)).toEqual({ days: 0, hours: 0 });
});
