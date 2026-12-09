/**
 * Stand-alone fake Nightscout for browser tests. Synthetic data only.
 * Control endpoints (test-only): POST /__control/reading?sgv=N, /__control/mode?m=ok|500,
 * /__control/stale (moves all data 40 minutes into the past).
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
const treatments = [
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
          const ms = Date.parse(t.created_at);
          return ms >= gte && ms <= lte;
        }),
      );
    }
    json(404, { status: 404 });
  })
  .listen(port, '127.0.0.1', () => console.warn(`mock nightscout on ${port}`));
