/**
 * Turns pino's JSON lines into plain text, one line per event:
 *
 *   2026-12-14T15:18:10.394Z INFO  signed in with a password reqId=req-1 username=alice
 *
 * Error stacks follow on indented lines. Fields pino always adds (pid, hostname) are left out.
 */

interface LineWriter {
  write(line: string): unknown;
}

const LEVELS: Record<number, string> = {
  10: 'TRACE',
  20: 'DEBUG',
  30: 'INFO',
  40: 'WARN',
  50: 'ERROR',
  60: 'FATAL',
};

const OMIT = new Set(['level', 'time', 'msg', 'pid', 'hostname', 'v']);

function formatValue(value: unknown): string {
  if (typeof value === 'string') return /^[^\s"=]+$/.test(value) ? value : JSON.stringify(value);
  if (value === null || typeof value !== 'object') return String(value);
  return JSON.stringify(value);
}

function addFields(out: string[], obj: Record<string, unknown>, prefix = ''): void {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) continue;
    const name = prefix + key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      addFields(out, value as Record<string, unknown>, `${name}.`);
    } else {
      out.push(`${name}=${formatValue(value)}`);
    }
  }
}

export function formatLogLine(json: string): string {
  let entry: Record<string, unknown>;
  try {
    entry = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return json.endsWith('\n') ? json : `${json}\n`;
  }
  const time = typeof entry.time === 'number' ? new Date(entry.time).toISOString() : '';
  const level = (LEVELS[entry.level as number] ?? String(entry.level)).padEnd(5);
  const parts = [time, level, String(entry.msg ?? '')].filter(Boolean);

  let stack: string | undefined;
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entry)) {
    if (OMIT.has(key)) continue;
    if (key === 'err' && value && typeof value === 'object') {
      const { message, stack: s, type, ...rest } = value as Record<string, unknown>;
      fields.err = message ?? type;
      if (Object.keys(rest).length) fields.errDetails = rest;
      if (typeof s === 'string') stack = s;
    } else {
      fields[key] = value;
    }
  }
  addFields(parts, fields);

  let line = parts.join(' ');
  if (stack) line += `\n${stack.replace(/^/gm, '    ')}`;
  return `${line}\n`;
}

/** A pino destination that writes plain text lines to `dest` (stdout by default). */
export function textLogStream(dest: LineWriter = process.stdout): LineWriter {
  return {
    write(chunk: string) {
      for (const json of String(chunk).split('\n')) {
        if (json) dest.write(formatLogLine(json));
      }
    },
  };
}
