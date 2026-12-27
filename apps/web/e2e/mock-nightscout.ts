/**
 * Stand-alone fake Nightscout for browser tests. Synthetic data only.
 * Control endpoints (test-only): POST /__control/reading?sgv=N, /__control/mode?m=ok|500,
 * /__control/stale (moves all data 40 minutes into the past). A path prefix before /api/ is
 * ignored, so http://127.0.0.1:18337/other is the same data under another URL.
 *
 * MOCK_SCENARIO=demo serves 30 days of plausible-looking synthetic data (meals, a high and a
 * low, carbs and insulin, a little different every day) for the README screenshots.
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

/** Enough days for the daily pattern and GMI of the long history periods. */
const SEED_DAYS = 20;

function seed(endMs: number) {
  entries = Array.from({ length: SEED_DAYS * 288 }, (_, i) => {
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

/** Repeatable pseudo-random number in [0, 1) per day and slot, so every day differs a little. */
function dayNoise(ms: number, slot: number): number {
  const day = Math.floor(ms / 86_400_000);
  const x = Math.sin(day * 12.9898 + slot * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** A made-up but realistic-looking day: flat night, three meal rises, a low in the evening. */
function demoValue(ms: number): number {
  const d = new Date(ms);
  const h = d.getHours() + d.getMinutes() / 60;
  const bump = (c: number, w: number, a: number) => a * Math.exp(-(((h - c) / w) ** 2));
  // Meals a bit earlier or later and bigger or smaller from day to day.
  const n = (slot: number, spread: number) => (dayNoise(ms, slot) - 0.5) * 2 * spread;
  const v =
    112 +
    n(0, 10) +
    8 * Math.sin((2 * Math.PI * h) / 24) +
    bump(8.1 + n(1, 0.5), 0.9, 95 * (1 + n(2, 0.35))) +
    bump(13.1 + n(3, 0.6), 1.0, 70 * (1 + n(4, 0.4))) +
    bump(19.1 + n(5, 0.6), 1.1, 125 * (1 + n(6, 0.35))) -
    bump(21.7 + n(7, 0.5), 0.7, 52 * (1 + n(8, 0.6))) -
    bump(3.5, 1.2, 22) +
    5 * Math.sin(ms / (17 * 60_000));
  return Math.round(Math.min(400, Math.max(45, v)));
}

/** A pump profile: three basal rates a day, in a real timezone. */
const profiles = [
  {
    _id: 'e2e-profile',
    defaultProfile: 'Default',
    startDate: '2024-01-01T00:00:00.000Z',
    store: {
      Default: {
        timezone: 'Europe/Amsterdam',
        units: 'mmol',
        basal: [
          { time: '00:00', timeAsSeconds: 0, value: 0.8 },
          { time: '06:00', timeAsSeconds: 21_600, value: 1.1 },
          { time: '22:00', timeAsSeconds: 79_200, value: 0.9 },
        ],
      },
    },
  },
];

/** A loop's temp basals: one every 30 minutes for 20 of them, the scheduled rate in between. */
let tempBasals: Record<string, unknown>[] = [];
function seedTempBasals(endMs: number, days: number) {
  tempBasals = [];
  const step = 30 * 60_000;
  for (let ms = Math.floor((endMs - days * 86_400_000) / step) * step; ms <= endMs; ms += step) {
    const absolute = Math.round((0.3 + 1.4 * dayNoise(ms, 90 + ((ms / step) % 48))) * 100) / 100;
    tempBasals.push({
      _id: `e2e-tb${ms}`,
      eventType: 'Temp Basal',
      created_at: new Date(ms).toISOString(),
      absolute,
      rate: absolute,
      duration: 20,
    });
  }
}

/** When the fake pump was last changed; fixed offsets, so ages are predictable. */
const changes = [
  { _id: 'e2e-site', eventType: 'Site Change', ageHours: 30 },
  { _id: 'e2e-insulin', eventType: 'Insulin Change', ageHours: 30 },
  { _id: 'e2e-sensor', eventType: 'Sensor Start', ageHours: 100 },
].map(({ ageHours, ...c }) => ({
  ...c,
  created_at: new Date(started - ageHours * 3600_000 - 60_000).toISOString(),
}));

/** What a loop app reports every few minutes (the shape AAPS and Trio use). */
function deviceStatus(beforeMs: number) {
  const ms = Math.min(beforeMs, Date.now()) - 2 * 60_000;
  const at = new Date(ms).toISOString();
  // 1% less per hour, and charged from 10% to 100% a day ago.
  const hoursAgo = Math.round((Date.now() - ms) / 3600_000);
  const percent = hoursAgo <= 24 ? 76 + hoursAgo : Math.min(100, hoursAgo - 15);
  return [
    {
      _id: 'e2e-ds',
      device: 'openaps://e2e-fixture',
      created_at: at,
      openaps: { iob: { iob: 1.85, time: at }, suggested: { COB: 24, timestamp: at } },
      pump: {
        clock: at,
        reservoir: 142.5,
        battery: { percent },
        status: { status: 'normal', suspended: false, timestamp: at },
      },
    },
  ];
}

/** Days of demo data: enough for the daily pattern and GMI over 30 days. */
const DEMO_DAYS = 30;

function seedDemo(endMs: number) {
  const n = DEMO_DAYS * 288;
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
  for (let day = 0; day < DEMO_DAYS; day++) {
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
seedTempBasals(Date.now() - 60_000, process.env.MOCK_SCENARIO === 'demo' ? DEMO_DAYS : SEED_DAYS);

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    // A path prefix (e.g. /other/api/v1/...) serves the same data as another "site".
    url.pathname = url.pathname.replace(/^\/[\w-]+(?=\/api\/)/, '');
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
    if (url.pathname === '/api/v1/devicestatus.json') {
      const before = Date.parse(url.searchParams.get('find[created_at][$lte]') ?? '');
      return json(200, deviceStatus(before || Infinity));
    }
    if (url.pathname === '/api/v1/profile.json') return json(200, profiles);
    if (url.pathname === '/api/v1/treatments.json') {
      const q = (k: string) => Date.parse(url.searchParams.get(`find[created_at][${k}]`) ?? '');
      const gte = q('$gte') || -Infinity;
      const lte = q('$lte') || Infinity;
      const lt = q('$lt') || Infinity;
      const type = url.searchParams.get('find[eventType]');
      const count = Number(url.searchParams.get('count') ?? 100);
      // Like Nightscout: newest first, at most `count`.
      return json(
        200,
        [...treatments, ...tempBasals, ...changes]
          .filter((t) => {
            const ms = Date.parse(String(t.created_at));
            return (
              ms >= gte &&
              ms <= lte &&
              ms < lt &&
              (type === null || t.eventType === type) &&
              !url.searchParams.has('find[enteredBy]')
            );
          })
          .sort((a, b) => Date.parse(String(b.created_at)) - Date.parse(String(a.created_at)))
          .slice(0, count),
      );
    }
    json(404, { status: 404 });
  })
  .listen(port, '127.0.0.1', () => console.warn(`mock nightscout on ${port}`));
