import {
  ArgumentsHost,
  BadRequestException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

function createHost(request: Record<string, unknown> = {}) {
  const response = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => ({ method: 'POST', path: '/api/v1/users', url: '/api/v1/users?token=private', ...request }),
    }),
  } as unknown as ArgumentsHost;

  return { host, response };
}

describe('AllExceptionsFilter', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns a generic production response for validation errors', () => {
    const { host, response } = createHost({ requestId: 'req-1' });
    const filter = new AllExceptionsFilter('production');
    const exception = new BadRequestException({
      message: ['property passwordHash should not exist'],
      error: 'Bad Request',
    });

    filter.catch(exception, host);

    expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 400,
      message: 'Solicitud inválida',
      path: '/api/v1/users',
      requestId: 'req-1',
    }));
    expect(JSON.stringify(response.json.mock.calls[0][0])).not.toContain('passwordHash');
  });

  it('does not expose internal messages, stack traces, query strings, or personal details in production', () => {
    const { host, response } = createHost();
    const filter = new AllExceptionsFilter('production');
    const exception = new HttpException({
      message: 'Internal SQL host db-private failed',
      code: 'EMAIL_NOT_VERIFIED',
      email: 'person@example.com',
      challengeId: 'challenge-123',
      emailSent: true,
    }, HttpStatus.FORBIDDEN);

    filter.catch(exception, host);

    const body = response.json.mock.calls[0][0] as Record<string, unknown>;
    expect(body).toMatchObject({
      statusCode: 403,
      message: 'Solicitud no autorizada',
      code: 'EMAIL_NOT_VERIFIED',
      challengeId: 'challenge-123',
      emailSent: true,
      path: '/api/v1/users',
    });
    expect(body).not.toHaveProperty('email');
    expect(JSON.stringify(body)).not.toMatch(/SQL host|person@example\.com|token=private|stack/i);
  });

  it('keeps a consistent generic 500 response and does not serialize the stack in production', () => {
    const { host, response } = createHost();
    const filter = new AllExceptionsFilter('production');

    filter.catch(new Error('private implementation detail'), host);

    const body = response.json.mock.calls[0][0] as Record<string, unknown>;
    expect(response.status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(body).toMatchObject({ statusCode: 500, message: 'Internal server error' });
    expect(body).toHaveProperty('timestamp');
    expect(body).toHaveProperty('path');
    expect(body).not.toHaveProperty('stack');
    expect(JSON.stringify(body)).not.toContain('private implementation detail');
  });

  it('preserves detailed HTTP messages and metadata in development', () => {
    const { host, response } = createHost();
    const filter = new AllExceptionsFilter('development');
    const exception = new HttpException({
      message: ['El campo passwordHash es inválido'],
      email: 'person@example.com',
    }, HttpStatus.BAD_REQUEST);

    filter.catch(exception, host);

    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 400,
      message: ['El campo passwordHash es inválido'],
      email: 'person@example.com',
      path: '/api/v1/users?token=private',
    }));
  });
});
