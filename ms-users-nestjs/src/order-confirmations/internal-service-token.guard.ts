import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

@Injectable()
export class InternalServiceTokenGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const provided = request.headers['x-service-token'];
    const expected = this.config.get<string>('ORDER_EMAIL_SERVICE_TOKEN');
    if (typeof provided !== 'string' || !expected) throw new UnauthorizedException();

    const actualDigest = createHash('sha256').update(provided).digest();
    const expectedDigest = createHash('sha256').update(expected).digest();
    if (!timingSafeEqual(actualDigest, expectedDigest)) throw new UnauthorizedException();
    return true;
  }
}