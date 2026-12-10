import * as argon2 from 'argon2';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service.js';

describe('AuthService login failure lock', () => {
  it('keeps the existing per-account lock while IP throttling is independent', async () => {
    const user = {
      id: 'user-id',
      passwordHash: await argon2.hash('correct-password', {
        memoryCost: 1024,
        timeCost: 1,
        parallelism: 1,
      }),
      failedLoginAttempts: 0,
      loginBlockedUntil: null as Date | null,
    };
    const manager = {
      findOne: vi.fn(async () => user),
      save: vi.fn(async () => user),
    };
    const usersRepository = {
      manager: {
        transaction: vi.fn(async (work: (tx: typeof manager) => unknown) => work(manager)),
      },
    };
    const usersService = { findForAuthentication: vi.fn(async () => user) };
    const auth = new AuthService(
      usersService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      usersRepository as never,
    );
    const failedLogin = { identifier: 'person@example.test', password: 'wrong-password' };

    await expect(auth.login(failedLogin)).rejects.toMatchObject({ status: 401 });
    await expect(auth.login(failedLogin)).rejects.toMatchObject({ status: 401 });
    await expect(auth.login(failedLogin)).rejects.toMatchObject({ status: 429 });
    expect(user.failedLoginAttempts).toBe(3);
    expect(user.loginBlockedUntil).toBeInstanceOf(Date);

    await expect(auth.login(failedLogin)).rejects.toMatchObject({ status: 429 });
    expect(user.failedLoginAttempts).toBe(3);
  });
});
