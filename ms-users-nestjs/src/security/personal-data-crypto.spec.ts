import { beforeAll, describe, expect, it } from 'vitest';
import {
  decryptPersonalValue,
  encryptPersonalValue,
  encryptedJsonTransformer,
  personalDataHmac,
} from './personal-data-crypto.js';

describe('personal-data-crypto', () => {
  beforeAll(() => {
    process.env.USERS_DATA_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');
    process.env.USERS_DATA_ENCRYPTION_KEY_ID = 'test-v1';
    process.env.USERS_DATA_HMAC_KEY = Buffer.alloc(32, 2).toString('base64');
  });

  it('cifra y descifra sin dejar el texto visible', () => {
    const encrypted = encryptPersonalValue('1712345678', 'cedula');
    expect(encrypted).not.toContain('1712345678');
    expect(decryptPersonalValue(encrypted, 'cedula')).toBe('1712345678');
  });

  it('usa un nonce aleatorio y vincula el valor al campo', () => {
    const first = encryptPersonalValue('dato', 'email');
    const second = encryptPersonalValue('dato', 'email');
    expect(first).not.toBe(second);
    expect(() => decryptPersonalValue(first, 'telefono')).toThrow();
  });

  it('calcula HMAC determinista con normalización de correo', () => {
    expect(personalDataHmac(' User@Example.com ', 'email'))
      .toBe(personalDataHmac('user@example.com', 'email'));
    expect(personalDataHmac('1712345678', 'cedula'))
      .not.toBe(personalDataHmac('1712345678', 'telefono'));
  });

  it('cifra objetos JSON completos para las columnas jsonb', () => {
    const transformer = encryptedJsonTransformer('auth_challenges.payload');
    const encrypted = transformer.to({ email: 'user@example.com', code: '123456' });
    expect(encrypted).not.toContain('user@example.com');
    expect(transformer.from(encrypted)).toEqual({ email: 'user@example.com', code: '123456' });
  });
});