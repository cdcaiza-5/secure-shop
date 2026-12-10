import { isIP } from 'node:net';

const TRUST_PROXY_ALIASES = new Set(['loopback', 'linklocal', 'uniquelocal']);

export function parseTrustedProxies(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  return value.split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean);
}

export function isValidTrustedProxySetting(value: string): boolean {
  const entries = parseTrustedProxies(value);
  if (!entries.length) return true;

  return entries.every((entry) => {
    if (TRUST_PROXY_ALIASES.has(entry)) return true;

    const [address, prefix, ...extra] = entry.split('/');
    const version = isIP(address);
    if (!version || extra.length > 0) return false;
    if (prefix === undefined) return true;
    if (!/^\d+$/.test(prefix)) return false;

    const bits = version === 4 ? 32 : 128;
    const length = Number(prefix);
    // /0 would make every address a trusted proxy, defeating the trust boundary.
    return length > 0 && length <= bits;
  });
}
