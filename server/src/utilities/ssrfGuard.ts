import dns from 'node:dns/promises';
import net from 'node:net';
import { AppError } from './appError.js';

export const ALLOWED_PORTS = new Set([80, 443, 8080, 8443]);

export const RESTRICTED_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'via',
  'cf-connecting-ip',
]);

export const SENSITIVE_HEADER_PATTERN =
  /authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|x-auth-token|token|secret/i;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
]);

export type DnsResolverFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsResolver: DnsResolverFn = async (hostname) => {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => ({ address: entry.address, family: entry.family }));
};

function parseIpv4Octets(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

export function isBlockedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return true;
  const [a, b, c] = octets;

  // 0.0.0.0/8 (unspecified / "this network")
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC 1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (Carrier-grade NAT / shared space)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata e.g. 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC 1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 0) return true;
  // 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 (TEST-NET documentation ranges)
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  // 192.168.0.0/16 (RFC 1918 private)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved / broadcast)
  if (a >= 224) return true;

  return false;
}

export function isBlockedIpv6(rawIp: string): boolean {
  const normalized = rawIp.toLowerCase().split('%')[0] ?? '';

  // Unspecified or loopback (::, ::1)
  if (normalized === '::' || normalized === '::1') return true;

  // IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (normalized.startsWith('::ffff:')) {
    const tail = normalized.slice('::ffff:'.length);
    if (net.isIPv4(tail)) {
      return isBlockedIpv4(tail);
    }
    const hexParts = tail.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (Number.isInteger(hi) && Number.isInteger(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isBlockedIpv4(ipv4);
      }
    }
    return true;
  }

  // Unique local addresses fc00::/7 (fc.. or fd..)
  if (/^f[cd][0-9a-f]{2}:/.test(normalized) || normalized === 'fc00::' || normalized === 'fd00::') {
    return true;
  }

  // Link-local fe80::/10
  if (/^fe[89ab][0-9a-f]:/.test(normalized)) {
    return true;
  }

  // Multicast ff00::/8
  if (/^ff[0-9a-f]{2}:/.test(normalized)) {
    return true;
  }

  // Documentation 2001:db8::/32
  if (normalized.startsWith('2001:db8:') || normalized.startsWith('2001:0db8:')) {
    return true;
  }

  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    return isBlockedIpv4(ip);
  }
  if (family === 6) {
    return isBlockedIpv6(ip);
  }
  return true;
}

export function normalizeAndValidateUrlSyntax(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError('Target URL must be a valid HTTP or HTTPS URL', 400, {
      code: 'INVALID_URL',
    });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError('Only HTTP and HTTPS protocols are allowed', 400, {
      code: 'INVALID_PROTOCOL',
    });
  }

  if (parsed.username || parsed.password) {
    throw new AppError('Embedded credentials in URLs are not allowed', 400, {
      code: 'URL_CREDENTIALS_FORBIDDEN',
    });
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local')
  ) {
    throw new AppError('Destination host is not allowed for security reasons', 400, {
      code: 'SSRF_BLOCKED',
    });
  }

  // Reject decimal/octal/hex obfuscated IPv4 literals or direct private IP literals.
  const unbracketed = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(unbracketed) && isBlockedIpAddress(unbracketed)) {
    throw new AppError('Destination IP range is restricted for security reasons', 400, {
      code: 'SSRF_BLOCKED',
    });
  }

  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
  if (!ALLOWED_PORTS.has(port)) {
    throw new AppError(`Destination port ${port} is not permitted`, 400, {
      code: 'PORT_NOT_ALLOWED',
    });
  }

  return parsed;
}

export interface ValidatedTarget {
  url: URL;
  hostname: string;
  port: number;
  resolvedAddress: string;
  family: number;
}

/**
 * Resolves the hostname once, validates every returned address against SSRF blocklists,
 * and returns a pinned IP so the outbound socket cannot be redirected via DNS rebinding.
 */
export async function validateOutboundTarget(
  rawUrl: string,
  options: { resolver?: DnsResolverFn; allowPrivateIpsForTests?: boolean } = {},
): Promise<ValidatedTarget> {
  const allowPrivate = options.allowPrivateIpsForTests === true;
  let parsed: URL;

  if (allowPrivate) {
    parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new AppError('Only HTTP and HTTPS protocols are allowed', 400, {
        code: 'INVALID_PROTOCOL',
      });
    }
    if (parsed.username || parsed.password) {
      throw new AppError('Embedded credentials in URLs are not allowed', 400, {
        code: 'URL_CREDENTIALS_FORBIDDEN',
      });
    }
  } else {
    parsed = normalizeAndValidateUrlSyntax(rawUrl);
  }

  const hostname = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;

  if (net.isIP(hostname)) {
    if (!allowPrivate && isBlockedIpAddress(hostname)) {
      throw new AppError('Destination IP range is restricted for security reasons', 400, {
        code: 'SSRF_BLOCKED',
      });
    }
    return {
      url: parsed,
      hostname,
      port,
      resolvedAddress: hostname,
      family: net.isIP(hostname),
    };
  }

  const resolver = options.resolver ?? defaultDnsResolver;
  let records: Array<{ address: string; family: number }>;
  try {
    records = await resolver(hostname);
  } catch {
    throw new AppError('Unable to resolve destination hostname', 400, {
      code: 'DNS_ERROR',
    });
  }

  if (!records || records.length === 0) {
    throw new AppError('Destination hostname did not resolve to any address', 400, {
      code: 'DNS_ERROR',
    });
  }

  for (const record of records) {
    if (!allowPrivate && isBlockedIpAddress(record.address)) {
      throw new AppError('Destination resolved to a restricted network address', 400, {
        code: 'SSRF_BLOCKED',
      });
    }
  }

  const chosen = records[0];
  return {
    url: parsed,
    hostname,
    port,
    resolvedAddress: chosen.address,
    family: chosen.family,
  };
}

export function isRestrictedHeaderName(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  if (!normalized || !/^[a-z0-9-]+$/.test(normalized)) {
    return true;
  }
  return RESTRICTED_REQUEST_HEADERS.has(normalized);
}

export function redactHeadersForLog(headers: Record<string, string>): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    safe[key] = SENSITIVE_HEADER_PATTERN.test(key) ? '[REDACTED]' : value;
  }
  return safe;
}
