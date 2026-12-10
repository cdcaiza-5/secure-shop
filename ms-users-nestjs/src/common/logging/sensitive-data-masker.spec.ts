import { describe, expect, it } from 'vitest';
import { maskSensitiveText, maskSensitiveValue } from './sensitive-data-masker.js';

describe('sensitive-data-masker', () => {
  it('oculta tokens, contraseñas y cédulas', () => {
    const input = 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature ' +
      'password=ClaveSecreta123 cedula=1712345678';
    const masked = maskSensitiveText(input);
    expect(masked).not.toContain('ClaveSecreta123');
    expect(masked).not.toContain('1712345678');
    expect(masked).not.toContain('eyJhbGci');
    expect(masked).toContain('[REDACTED]');
  });

  it('oculta la cédula en rutas y objetos JSON anidados', () => {
    expect(maskSensitiveText('/api/v1/users/cedula/1712345678')).not.toContain('1712345678');
    const value = maskSensitiveValue({
      message: 'login',
      nested: { accessToken: 'token-secreto', cedula: '0102030405' },
    }) as { nested: { accessToken: string; cedula: string } };
    expect(value.nested.accessToken).toBe('[REDACTED]');
    expect(value.nested.cedula).toBe('[REDACTED]');
  });
});