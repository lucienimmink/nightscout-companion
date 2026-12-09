/**
 * Stand-alone fake Nightscout for browser tests. Synthetic data only.
 * Control endpoints (test-only): POST /__control/reading?sgv=N, /__control/mode?m=ok|500,
 * /__control/stale (moves all data 40 minutes into the past).
 *
 * MOCK_SCENARIO=demo serves three days of plausible-looking synthetic data (meals, a high and a
 * low, carbs and insulin) for the README screenshots.
 */
import http from 'node:http';

const port = Number(process.env.MOCK_PORT ?? 18337);
let mode = 'ok';
let entries: {
  _id: string;
  type: string;
  sgv: number;
  date: number;
  direction: string;
  device: string;
}[] = [];

function seed(endMs: number) {
  entries = Array.from({ length: 288 }, (_, i) => {
    const date = endMs - i * 5 * 60_000;
    return {
      _id: `e2e${date}`,
      type: 'sgv',
      sgv: 120 + Math.round(35 * Math.sin(i / 10)),
      date,
      direction: 'Flat',
      device: 'e2e-fixture',
    };
  });
}
seed(Date.now() - 60_000);

const started = Date.now();
let treatments: Record<string, unknown>[] = [
  {
    _id: 'e2e-t1',
    eventType: 'Meal Bolus',
    created_at: new Date(started - 90 * 60_000).toISOString(),
    carbs: 30,
    insulin: 3,
    notes: 'synthetic',
  },
  {
    _id: 'e2e-t2',
    eventType: 'Correction Bolus',
    created_at: new Date(started - 40 * 60_000).toISOString(),
    insulin: 1.5,
  },
];

/** A made-up but realistic-looking day: flat night, three meal rises, a low in the evening. */
function demoValue(ms: number): number {
  const d = new Date(ms);
  const h = d.getHours() + d.getMinutes() / 60;
  const bump = (c: number, w: number, a: number) => a * Math.exp(-(((h - c) / w) ** 2));
  const v =
    112 +
    8 * Math.sin((2 * Math.PI * h) / 24) +
    bump(8.1, 0.9, 95) +
    bump(13.1, 1.0, 70) +
    bump(19.1, 1.1, 125) -
    bump(21.7, 0.7, 52) -
    bump(3.5, 1.2, 22) +
    5 * Math.sin(ms / (17 * 60_000));
  return Math.round(Math.min(400, Math.max(45, v)));
}

function seedDemo(endMs: number) {
  const n = 3 * 288;
  const values = Array.from({ length: n }, (_, i) => demoValue(endMs - i * 5 * 60_000));
  entries = values.map((sgv, i) => {
    const date = endMs - i * 5 * 60_000;
    const delta = i + 1 < n ? sgv - values[i + 1]! : 0;
    const direction =
      delta > 10
        ? 'SingleUp'
        : delta > 5
          ? 'FortyFiveUp'
          : delta < -10
            ? 'SingleDown'
            : delta < -5
              ? 'FortyFiveDown'
              : 'Flat';
    return { _id: `demo${date}`, type: 'sgv', sgv, date, direction, device: 'demo-fixture' };
  });
  treatments = [];
  for (let day = 0; day < 3; day++) {
    const base = new Date(endMs - day * 86_400_000);
    for (const [h, m, eventType, carbs, insulin] of [
      [7, 40, 'Meal Bolus', 45, 4.5],
      [12, 40, 'Meal Bolus', 60, 5],
      [18, 40, 'Meal Bolus', 70, 6.5],
      [21, 45, 'Carb Correction', 15, undefined],
    ] as const) {
      const at = new Date(base);
      at.setHours(h, m, 0, 0);
      if (at.getTime() > endMs) continue;
      treatments.push({
        _id: `demo-t${at.getTime()}`,
        eventType,
        created_at: at.toISOString(),
        carbs,
        ...(insulin ? { insulin } : {}),
      });
    }
  }
}
if (process.env.MOCK_SCENARIO === 'demo') seedDemo(Date.now() - 60_000);

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/__control/reading') {
      const date = Date.now();
      entries.unshift({
        _id: `e2e${date}`,
        type: 'sgv',
        sgv: Number(url.searchParams.get('sgv')),
        date,
        direction: 'SingleUp',
        device: 'e2e-fixture',
      });
      return json(200, { ok: true });
    }
    if (url.pathname === '/__control/mode') {
      mode = url.searchParams.get('m') ?? 'ok';
      return json(200, { mode });
    }
    if (url.pathname === '/__control/stale') {
      seed(Date.now() - 40 * 60_000);
      return json(200, { ok: true });
    }
    if (url.pathname === '/__control/reset') {
      mode = 'ok';
      seed(Date.now() - 60_000);
      return json(200, { ok: true });
    }
    if (mode !== 'ok') return json(500, { status: 500 });
    if (url.pathname === '/api/v1/verifyauth') {
      return json(200, {
        status: 200,
        message: { canRead: true, canWrite: false, isAdmin: false, message: 'OK' },
      });
    }
    if (url.pathname === '/api/v1/entries/sgv.json') {
      const gte = Number(url.searchParams.get('find[date][$gte]') ?? -Infinity);
      const lte = Number(url.searchParams.get('find[date][$lte]') ?? Infinity);
      const count = Number(url.searchParams.get('count') ?? 10);
      return json(200, entries.filter((e) => e.date >= gte && e.date <= lte).slice(0, count));
    }
    if (url.pathname === '/api/v1/treatments.json') {
      const gte = Date.parse(url.searchParams.get('find[created_at][$gte]') ?? '') || -Infinity;
      const lte = Date.parse(url.searchParams.get('find[created_at][$lte]') ?? '') || Infinity;
      return json(
        200,
        treatments.filter((t) => {
          const ms = Date.parse(String(t.created_at));
          return ms >= gte && ms <= lte;
        }),
      );
    }
    json(404, { status: 404 });
  })
  .listen(port, '127.0.0.1', () => console.warn(`mock nightscout on ${port}`));
