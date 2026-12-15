/**
 * Round tick values for a value axis that starts at zero: steps of 1, 2, 2.5 or 5 times a power
 * of ten, up to the first tick at or above `max`. Of the steps that need at most `maxSteps`
 * ticks, the one whose top is closest above `max` (then the one nearest four steps). `integer`
 * for counts: no fractional steps.
 */
export function niceTicks(max: number, integer = false, maxSteps = 6): number[] {
  const m = Math.max(max, integer ? 1 : 1e-9);
  const magnitude = 10 ** Math.floor(Math.log10(m));
  const factors = integer ? [1, 2, 5] : [1, 2, 2.5, 5];
  const candidates = [magnitude / 10, magnitude, magnitude * 10]
    .flatMap((mag) => factors.map((f) => f * mag))
    .filter((s) => !integer || (Number.isInteger(s) && s >= 1))
    .map((step) => ({ step, count: Math.max(1, Math.ceil(m / step - 1e-9)) }))
    .filter((c) => c.count <= maxSteps);
  const best = candidates.reduce((a, b) => {
    const ta = a.step * a.count;
    const tb = b.step * b.count;
    if (Math.abs(ta - tb) > 1e-9) return tb < ta ? b : a;
    return Math.abs(b.count - 4) < Math.abs(a.count - 4) ? b : a;
  });
  return Array.from({ length: best.count + 1 }, (_, i) => Number((i * best.step).toFixed(6)));
}
