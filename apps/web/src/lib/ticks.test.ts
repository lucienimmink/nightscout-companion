import { describe, expect, it } from 'vitest';
import { niceTicks } from './ticks.ts';

describe('niceTicks', () => {
  it('starts at zero and ends at or above the maximum, in round steps', () => {
    expect(niceTicks(18, true)).toEqual([0, 5, 10, 15, 20]);
    expect(niceTicks(3, true)).toEqual([0, 1, 2, 3]);
    expect(niceTicks(0, true)).toEqual([0, 1]);
    expect(niceTicks(11.2)).toEqual([0, 2, 4, 6, 8, 10, 12]);
    expect(niceTicks(220)).toEqual([0, 50, 100, 150, 200, 250]);
  });

  it('never makes fractional steps for counts', () => {
    expect(niceTicks(2, true)).toEqual([0, 1, 2]);
    expect(niceTicks(7, true).every(Number.isInteger)).toBe(true);
  });
});
