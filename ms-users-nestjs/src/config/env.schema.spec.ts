import { describe, expect, it } from 'vitest';
import { envSchema } from './env.schema.js';

const requiredEnvironment = {
  DB_HOST: 'localhost',
  DB_USERNAME: 'users_app',
  DB_PASSWORD: 'test-password-not-a-secret',
  DB_DATABASE: 'users_db',
  JWT_SECRET: 'test-jwt-secret-with-at-least-32-characters',
  USERS_DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  USERS_DATA_HMAC_KEY: Buffer.alloc(32, 2).toString('base64'),
};

describe('envSchema', () => {
  it('defaults NODE_ENV to production', () => {
    expect(envSchema.parse(requiredEnvironment).NODE_ENV).toBe('production');
  });

  it('allows development to be selected explicitly', () => {
    expect(envSchema.parse({ ...requiredEnvironment, NODE_ENV: 'development' }).NODE_ENV)
      .toBe('development');
  });

  it('leaves proxy trust disabled when no trusted proxies are configured', () => {
    expect(envSchema.parse(requiredEnvironment).TRUST_PROXY).toBe('');
  });

  it.each(['172.16.0.0/12', '127.0.0.2/32', 'uniquelocal', 'loopback, linklocal']) (
    'accepts explicit trusted proxy ranges: %s', (trustProxy) => {
      expect(envSchema.parse({ ...requiredEnvironment, TRUST_PROXY: trustProxy }).TRUST_PROXY)
        .toBe(trustProxy);
    },
  );

  it.each(['true', '1', '*', '0.0.0.0/0', '172.16.0.0/99', 'not-an-ip']) (
    'rejects unsafe or invalid proxy trust values: %s', (trustProxy) => {
      expect(envSchema.safeParse({ ...requiredEnvironment, TRUST_PROXY: trustProxy }).success)
        .toBe(false);
    },
  );
});
