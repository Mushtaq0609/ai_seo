import dns from "node:dns/promises";
import net from "node:net";

export const AUDIT_FETCH_TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 5;
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB cap per URL for shared-hosting RAM safety

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export class SsrfBlockedError extends Error {
  readonly code = "SSRF_BLOCKED";
  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isBlockedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return true;
  const [a, b] = octets;

  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
  if (a === 192 && b === 0 && octets[2] === 0) return true; // 192.0.0.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a >= 224) return true; // Multicast & reserved (224.0.0.0/4+)

  return false;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const trimmed = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  const family = net.isIP(trimmed);
  if (family === 4) {
    return isBlockedIpv4(trimmed);
  }
  if (family !== 6) {
    return true;
  }

  const lower = trimmed.toLowerCase();
  if (lower === "::" || lower === "::1") return true;

  // Handle IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (lower.startsWith("::ffff:")) {
    const tail = lower.slice("::ffff:".length);
    if (net.isIP(tail) === 4) {
      return isBlockedIpv4(tail);
    }
    const hexParts = tail.split(":");
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0]!, 16);
      const lo = Number.parseInt(hexParts[1]!, 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isBlockedIpv4(ipv4);
      }
    }
    return true;
  }

  const firstGroupHex = lower.split(":")[0] || "0";
  const firstGroup = Number.parseInt(firstGroupHex, 16);
  if (!Number.isFinite(firstGroup)) return true;

  // fc00::/7 Unique Local IPv6
  if ((firstGroup & 0xfe00) === 0xfc00) return true;
  // fe80::/10 Link-Local IPv6
  if ((firstGroup & 0xffc0) === 0xfe80) return true;
  // ff00::/8 Multicast
  if ((firstGroup & 0xff00) === 0xff00) return true;

  return false;
}

export function normalizeBareDomain(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]!
    .split(":")[0]!
    .replace(/^www\./, "");
}

export function matchesProjectDomain(hostname: string, projectDomain: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^www\./, "");
  const bare = normalizeBareDomain(projectDomain);
  if (!host || !bare) return false;
  if (net.isIP(host) !== 0) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return false;
  }
  return host === bare || host.endsWith(`.${bare}`);
}

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  return dns.lookup(hostname, { all: true });
};

export async function assertSafeTargetUrl(
  rawUrl: string,
  projectDomain: string,
  options?: { dnsLookup?: DnsLookupFn }
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SsrfBlockedError(`Blocked unsupported protocol: ${parsed.protocol}`);
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError("Blocked URL containing embedded credentials");
  }

  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
    throw new SsrfBlockedError(`Blocked non-standard port: ${parsed.port}`);
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(hostname) !== 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new SsrfBlockedError(`Blocked direct IP address: ${hostname}`);
    }
    throw new SsrfBlockedError(`URL hostname must match project domain "${projectDomain}"`);
  }

  if (!matchesProjectDomain(hostname, projectDomain)) {
    throw new SsrfBlockedError(
      `URL host "${hostname}" does not match project domain "${projectDomain}"`
    );
  }

  const lookup = options?.dnsLookup ?? defaultDnsLookup;
  const records = await lookup(hostname);
  if (!records || records.length === 0) {
    throw new SsrfBlockedError(`Hostname "${hostname}" did not resolve to any IP address`);
  }

  for (const record of records) {
    if (isBlockedIpAddress(record.address)) {
      throw new SsrfBlockedError(
        `Blocked private/loopback/link-local IP resolution (${record.address}) for "${hostname}"`
      );
    }
  }

  return parsed;
}

export interface SafeFetchResult {
  status: number;
  finalUrl: string;
  redirectCount: number;
  contentType: string;
  bodyText: string;
}

export async function safeFetchWithTimeout(
  rawUrl: string,
  projectDomain: string,
  options?: {
    timeoutMs?: number;
    maxRedirects?: number;
    dnsLookup?: DnsLookupFn;
    userAgent?: string;
  }
): Promise<SafeFetchResult> {
  const timeoutMs = options?.timeoutMs ?? AUDIT_FETCH_TIMEOUT_MS;
  const maxRedirects = options?.maxRedirects ?? MAX_REDIRECTS;
  const userAgent =
    options?.userAgent ?? "SearchLensSEO-TechnicalAudit/1.0 (+https://searchlens.seo)";

  let currentUrl = rawUrl;
  let redirectCount = 0;

  while (true) {
    const validated = await assertSafeTargetUrl(currentUrl, projectDomain, {
      dnsLookup: options?.dnsLookup,
    });

    const response = await fetch(validated.toString(), {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent": userAgent,
        Accept: "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.5",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        return {
          status: response.status,
          finalUrl: validated.toString(),
          redirectCount,
          contentType: response.headers.get("content-type") ?? "",
          bodyText: "",
        };
      }

      if (redirectCount >= maxRedirects) {
        throw new Error(`Exceeded maximum redirect hops (${maxRedirects})`);
      }

      redirectCount += 1;
      currentUrl = new URL(location, validated).toString();
      continue;
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    const sliced =
      buffer.byteLength > MAX_RESPONSE_BYTES
        ? buffer.subarray(0, MAX_RESPONSE_BYTES)
        : buffer;

    return {
      status: response.status,
      finalUrl: validated.toString(),
      redirectCount,
      contentType: response.headers.get("content-type") ?? "",
      bodyText: sliced.toString("utf8"),
    };
  }
}
