import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { BlockList, isIP } from 'node:net';

/**
 * Upstream URL policy (SSRF protection).
 *
 * - Only http/https, no embedded credentials.
 * - https to public addresses is allowed by default.
 * - Private, loopback, link-local and other special ranges are blocked unless the host
 *   (hostname, IP or CIDR) is on the server-side allowlist NSC_UPSTREAM_ALLOWLIST.
 * - Plain http is only allowed for allowlisted hosts.
 * - The address check runs inside the socket's DNS lookup, so the IP that is validated is
 *   the IP that is connected to (no DNS-rebinding window). Redirects are never followed.
 */

const blocked = new BlockList();
// IPv4 special-purpose ranges (RFC 6890 and friends)
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
// IPv6 special-purpose ranges
for (const [net, prefix] of [
  ['::', 128],
  // IPv4-mapped (::ffff:0:0/96) is deliberately not listed: BlockList would then match every
  // IPv4 address. Mapped addresses are unwrapped in isPublicAddress instead.
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped?.[1]) return isPublicAddress(mapped[1]);
    return !blocked.check(ip, 'ipv6');
  }
  return false;
}

export class UrlPolicyError extends Error {
  readonly reason: 'scheme' | 'credentials' | 'host' | 'address';

  constructor(message: string, reason: 'scheme' | 'credentials' | 'host' | 'address') {
    super(message);
    this.reason = reason;
  }
}

export class UpstreamPolicy {
  private readonly hosts = new Set<string>();
  private readonly nets = new BlockList();
  private hasNets = false;

  constructor(allowlist: string[]) {
    for (const entry of allowlist) {
      const [addr, prefix] = entry.split('/');
      const family = addr ? isIP(addr) : 0;
      if (family && addr) {
        const type = family === 4 ? 'ipv4' : 'ipv6';
        if (prefix !== undefined) this.nets.addSubnet(addr, Number(prefix), type);
        else this.nets.addAddress(addr, type);
        this.hasNets = true;
      } else if (entry) {
        this.hosts.add(entry.toLowerCase());
      }
    }
  }

  private hostAllowlisted(hostname: string): boolean {
    return this.hosts.has(hostname.toLowerCase());
  }

  private addressAllowlisted(ip: string): boolean {
    if (!this.hasNets) return false;
    const family = isIP(ip);
    return family !== 0 && this.nets.check(ip, family === 4 ? 'ipv4' : 'ipv6');
  }

  /** Static validation of a URL, before any network access. Returns the normalised URL. */
  validateUrl(raw: string): URL {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new UrlPolicyError('Invalid URL', 'scheme');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new UrlPolicyError('Only http and https URLs are allowed', 'scheme');
    }
    if (url.username || url.password) {
      throw new UrlPolicyError('URLs may not contain credentials', 'credentials');
    }
    const hostname = stripBrackets(url.hostname);
    const literal = isIP(hostname) !== 0;
    const allowlisted =
      this.hostAllowlisted(hostname) || (literal && this.addressAllowlisted(hostname));
    if (url.protocol === 'http:' && !allowlisted) {
      throw new UrlPolicyError(
        'Plain http is only allowed for hosts on the server allowlist (NSC_UPSTREAM_ALLOWLIST); use https',
        'scheme',
      );
    }
    if (literal && !allowlisted && !isPublicAddress(hostname)) {
      throw new UrlPolicyError(
        'Private or local addresses must be on the server allowlist (NSC_UPSTREAM_ALLOWLIST)',
        'address',
      );
    }
    if (
      !literal &&
      !allowlisted &&
      /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(hostname)
    ) {
      throw new UrlPolicyError('Local hostnames must be on the server allowlist', 'host');
    }
    return url;
  }

  /**
   * A dns.lookup replacement for http(s).request that rejects addresses the policy does not
   * allow. Used for every upstream connection.
   */
  lookupFor(hostname: string) {
    const allowlistedHost = this.hostAllowlisted(hostname);
    return (
      host: string,
      options: { all?: boolean; family?: number | string },
      callback: (
        err: NodeJS.ErrnoException | null,
        address: string | LookupAddress[],
        family?: number,
      ) => void,
    ): void => {
      dnsLookup(host, { all: true, family: options.family as 0 | 4 | 6 }, (err, addresses) => {
        if (err) return callback(err, '');
        const allowed = addresses.filter(
          (a) =>
            allowlistedHost || this.addressAllowlisted(a.address) || isPublicAddress(a.address),
        );
        if (allowed.length === 0 || allowed.length !== addresses.length) {
          const e = new UrlPolicyError(
            'Host resolves to a private or local address that is not on the server allowlist',
            'address',
          ) as UrlPolicyError & NodeJS.ErrnoException;
          e.code = 'EBLOCKED';
          return callback(e, '');
        }
        if (options.all) return callback(null, allowed);
        const first = allowed[0]!;
        callback(null, first.address, first.family);
      });
    };
  }
}

function stripBrackets(h: string): string {
  return h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
}
