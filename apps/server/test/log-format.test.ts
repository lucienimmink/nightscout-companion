import { describe, expect, it } from 'vitest';
import { formatLogLine, textLogStream } from '../src/log-format.ts';

describe('text log format', () => {
  const time = Date.UTC(2026, 11, 14, 15, 18, 10, 394);

  it('writes time, level, message and fields on one line', () => {
    const json = JSON.stringify({
      level: 30,
      time,
      pid: 1,
      hostname: 'h',
      reqId: 'req-1',
      msg: 'request completed',
      req: { method: 'GET', url: '/api/v1/health' },
      res: { statusCode: 200 },
      note: 'two words',
    });
    expect(formatLogLine(json)).toBe(
      '2026-12-14T15:18:10.394Z INFO  request completed reqId=req-1 req.method=GET ' +
        'req.url=/api/v1/health res.statusCode=200 note="two words"\n',
    );
  });

  it('puts an error stack on indented lines after the message', () => {
    const json = JSON.stringify({
      level: 50,
      time,
      msg: 'unhandled error',
      err: { type: 'Error', message: 'boom', stack: 'Error: boom\n    at x' },
    });
    expect(formatLogLine(json)).toBe(
      '2026-12-14T15:18:10.394Z ERROR unhandled error err=boom\n    Error: boom\n        at x\n',
    );
  });

  it('passes through lines that are not JSON', () => {
    const out: string[] = [];
    textLogStream({ write: (l) => out.push(l) }).write('not json\n');
    expect(out).toEqual(['not json\n']);
  });
});
