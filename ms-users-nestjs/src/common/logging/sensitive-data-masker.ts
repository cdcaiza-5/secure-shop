const REDACTED = '[REDACTED]';

const SECRET_ASSIGNMENT = /(\b(?:password|currentPassword|newPassword|token|accessToken|refreshToken|secret|apiKey|code|authorization|cookie|set-cookie|x-api-key)\b["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,}]+)/gi;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const CEDULA_PATH = /(\/users\/cedula\/)[0-9]{10}/gi;
const CEDULA = /\b[0-9]{10}\b/g;
const SECRET_KEY = /^(?:password|currentPassword|newPassword|token|accessToken|refreshToken|secret|apiKey|code|authorization|cookie|set-cookie|x-api-key|cedula|telefono|email)$/i;

export function maskSensitiveText(value: string): string {
  return value
    .replace(BEARER, `Bearer ${REDACTED}`)
    .replace(JWT, REDACTED)
    .replace(SECRET_ASSIGNMENT, `$1${REDACTED}`)
    .replace(CEDULA_PATH, `$1${REDACTED}`)
    .replace(CEDULA, REDACTED);
}

export function maskSensitiveValue(value: unknown): unknown {
  if (typeof value === 'string') return maskSensitiveText(value);
  if (Array.isArray(value)) return value.map(maskSensitiveValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        SECRET_KEY.test(key) ? REDACTED : maskSensitiveValue(entry),
      ]),
    );
  }
  return value;
}