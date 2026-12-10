import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  Controller,
  Module,
  Post,
  Req,
  type INestApplication,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Request } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseTrustedProxies } from '../config/trusted-proxies.js';
import { AuthController } from './auth.controller.js';

@Controller('auth')
class LoginThrottleHarnessController {
  @Post('login')
  @Throttle({ default: { limit: 2, ttl: 60_000 } })
  login(@Req() req: Request) {
    return { clientIp: req.ip };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([{ name: 'default', limit: 100, ttl: 60_000 }])],
  controllers: [LoginThrottleHarnessController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
class LoginThrottleHarnessModule {}

function listen(server: Server, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => {
      server.off('error', reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

describe('login rate limiting behind a trusted proxy', () => {
  let app: INestApplication;
  let appPort: number;
  let proxy: Server;
  let proxyPort: number;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [LoginThrottleHarnessModule] }).compile();
    app = module.createNestApplication();
    app.set('trust proxy', parseTrustedProxies('127.0.0.2/32'));
    await app.init();
    appPort = await listen(app.getHttpServer() as Server, '127.0.0.1');

    // This test proxy accepts a simulated client address and forwards it as
    // X-Forwarded-For from a distinct, explicitly trusted loopback address.
    proxy = createServer((incoming, outgoing) => {
      const clientIp = incoming.headers['x-test-client-ip'];
      const upstream = httpRequest({
        host: '127.0.0.1',
        port: appPort,
        path: incoming.url,
        method: incoming.method,
        localAddress: '127.0.0.2',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': typeof clientIp === 'string' ? clientIp : '',
        },
      }, (response) => {
        outgoing.writeHead(response.statusCode ?? 500, response.headers);
        response.pipe(outgoing);
      });
      upstream.on('error', () => {
        outgoing.writeHead(502);
        outgoing.end();
      });
      incoming.pipe(upstream);
    });
    proxyPort = await listen(proxy, '127.0.0.2');
  });

  afterAll(async () => {
    await close(proxy);
    await app.close();
  });

  it('retains the existing five-attempt login route limit', () => {
    const loginHandler = Object.getOwnPropertyDescriptor(AuthController.prototype, 'login')?.value;
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', loginHandler)).toBe(5);
  });

  async function throughProxy(clientIp: string) {
    return new Promise<{ status: number; body: { clientIp?: string } }>((resolve, reject) => {
      const outgoing = httpRequest({
        host: '127.0.0.2',
        port: proxyPort,
        path: '/auth/login',
        method: 'POST',
        headers: { 'x-test-client-ip': clientIp },
      }, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => { body += chunk; });
        response.on('end', () => resolve({
          status: response.statusCode ?? 500,
          body: body ? JSON.parse(body) as { clientIp?: string } : {},
        }));
      });
      outgoing.on('error', reject);
      outgoing.end();
    });
  }

  it('keeps per-IP counters isolated and ignores spoofed forwarding headers from untrusted sources', async () => {
    const clientA = '198.51.100.10';
    const clientB = '198.51.100.11';

    expect((await throughProxy(clientA)).status).toBe(201);
    expect((await throughProxy(clientA)).status).toBe(201);
    expect((await throughProxy(clientA)).status).toBe(429);

    const firstFromB = await throughProxy(clientB);
    const secondFromB = await throughProxy(clientB);
    expect(firstFromB).toMatchObject({ status: 201, body: { clientIp: clientB } });
    expect(secondFromB).toMatchObject({ status: 201, body: { clientIp: clientB } });
    expect((await throughProxy(clientB)).status).toBe(429);

    const spoofed = await request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Forwarded-For', clientA)
      .expect(201);
    expect(spoofed.body.clientIp).not.toBe(clientA);
    expect(spoofed.body.clientIp).toMatch(/127\.0\.0\.1$/);
    expect((await throughProxy(clientA)).status).toBe(429);
  });
});
