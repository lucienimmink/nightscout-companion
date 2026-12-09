import { describe, expect, it } from 'vitest';
import { getJson, UpstreamError } from '../src/nightscout/http.ts';
import { isPublicAddress, UpstreamPolicy } from '../src/nightscout/ssrf.ts';

describe('isPublicAddress', () => {
  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    '%s is public',
    (ip) => {
      expect(isPublicAddress(ip)).toBe(true);
    },
  );
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.17.0.2',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    'not-an-ip',
  ])('%s is not public', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
});

describe('UpstreamPolicy.validateUrl', () => {
  const policy = new UpstreamPolicy(['nightscout', '192.168.1.0/24']);

  it('allows https to public hosts', () => {
    expect(policy.validateUrl('https://example.herokuapp.com/').hostname).toBe(
      'example.herokuapp.com',
    );
    expect(policy.validateUrl('https://8.8.8.8/').hostname).toBe('8.8.8.8');
  });

  it('allows allowlisted Docker hostnames and subnets, also over http', () => {
    expect(() => policy.validateUrl('http://nightscout:1337')).not.toThrow();
    expect(() => policy.validateUrl('http://192.168.1.20:1337')).not.toThrow();
  });

  it.each([
    ['ftp scheme', 'ftp://example.com/'],
    ['file scheme', 'file:///etc/passwd'],
    ['credentials', 'https://user:pass@example.com/'],
    ['plain http to public host', 'http://example.com/'],
    ['loopback literal', 'https://127.0.0.1/'],
    ['metadata endpoint', 'https://169.254.169.254/'],
    ['private literal outside allowlist', 'https://10.0.0.5/'],
    ['IPv6 loopback', 'https://[::1]/'],
    ['localhost name', 'https://localhost/'],
    ['.internal name', 'https://metadata.google.internal/'],
    ['garbage', 'not a url'],
  ])('blocks %s', (_name, url) => {
    expect(() => policy.validateUrl(url)).toThrow();
  });
});

describe('connect-time DNS check', () => {
  it('rejects a hostname that resolves to a private address (DNS rebinding)', async () => {
    const policy = new UpstreamPolicy([]);
    const lookup = policy.lookupFor('localhost');
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) =>
      lookup('localhost', { all: true }, (e) => resolve(e)),
    );
    expect(err?.code).toBe('EBLOCKED');
  });

  it('allows the same host when it is allowlisted by name', async () => {
    const policy = new UpstreamPolicy(['localhost']);
    const lookup = policy.lookupFor('localhost');
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) =>
      lookup('localhost', { all: true }, (e) => resolve(e)),
    );
    expect(err).toBeNull();
  });

  it('getJson refuses blocked URLs without network access', async () => {
    const policy = new UpstreamPolicy([]);
    await expect(
      getJson(policy, {
        url: new URL('https://127.0.0.1/'),
        headers: {},
        timeoutMs: 1000,
        maxBytes: 1000,
      }),
    ).rejects.toMatchObject({ kind: 'blocked' } satisfies Partial<UpstreamError>);
  });
});
