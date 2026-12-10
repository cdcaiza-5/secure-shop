import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import type { ValueTransformer } from 'typeorm';

const PREFIX = 'v1';
const ALGORITHM = 'aes-256-gcm';

function keyFrom(name: string): Buffer {
  const value = process.env[name];
  if (!value) throw new Error(`${name} no está configurada`);
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error(`${name} debe ser una clave base64 de 32 bytes`);
  return key;
}

function keyId() {
  return process.env.USERS_DATA_ENCRYPTION_KEY_ID ?? 'users-v1';
}

function aad(field: string) {
  return Buffer.from(`secure-shop/users/${field}/v1`, 'utf8');
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(`${PREFIX}.`);
}

export function encryptPersonalValue(value: string, field: string): string {
  if (isEncrypted(value)) return value;
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, keyFrom('USERS_DATA_ENCRYPTION_KEY'), iv);
  cipher.setAAD(aad(field));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    PREFIX,
    keyId(),
    iv.toString('base64url'),
    tag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

export function decryptPersonalValue(value: string, field: string): string {
  if (!isEncrypted(value)) return value;
  const [prefix, storedKeyId, iv, tag, encrypted, extra] = value.split('.');
  if (prefix !== PREFIX || !storedKeyId || !iv || !tag || encrypted === undefined || extra !== undefined) {
    throw new Error('Formato de dato cifrado inválido');
  }
  if (storedKeyId !== keyId()) throw new Error('La clave de cifrado no coincide con el dato');
  const decipher = createDecipheriv(ALGORITHM, keyFrom('USERS_DATA_ENCRYPTION_KEY'), Buffer.from(iv, 'base64url'));
  decipher.setAAD(aad(field));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

function normalize(value: string, kind: 'email' | 'cedula' | 'telefono' | 'googleSub') {
  const trimmed = value.trim();
  return kind === 'email' ? trimmed.toLowerCase() : trimmed;
}

export function personalDataHmac(value: string, kind: 'email' | 'cedula' | 'telefono' | 'googleSub'): string {
  return createHmac('sha256', keyFrom('USERS_DATA_HMAC_KEY'))
    .update(`users.${kind}.v1\0${normalize(value, kind)}`, 'utf8')
    .digest('hex');
}

export function personalDataTransformer(field: string): ValueTransformer {
  return {
    to: (value: string | null | undefined) => value == null ? value : encryptPersonalValue(value, field),
    from: (value: string | null | undefined) => value == null ? value : decryptPersonalValue(value, field),
  };
}

export function encryptedJsonTransformer(field: string): ValueTransformer {
  return {
    to: (value: unknown) => value == null
      ? value
      : encryptPersonalValue(JSON.stringify(value), field),
    from: (value: unknown) => {
      if (value == null) return value;
      const encrypted = typeof value === 'string' ? value : JSON.stringify(value);
      return JSON.parse(decryptPersonalValue(encrypted, field));
    },
  };
}