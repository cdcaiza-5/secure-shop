import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { MoreThan, Repository } from 'typeorm';
import { User } from '../users/entities/user.entity.js';
import { AuthChallenge } from './auth-challenge.entity.js';
import { GmailSender } from './gmail-sender.service.js';
import { EmailCodeDto } from './verification.dto.js';
import { personalDataHmac } from '../security/personal-data-crypto.js';

export interface VerificationStart {
  challengeId: string;
  emailSent: boolean;
}

@Injectable()
export class EmailVerificationService {
  constructor(
    @InjectRepository(AuthChallenge) private readonly challenges: Repository<AuthChallenge>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly config: ConfigService,
    private readonly gmail: GmailSender,
  ) {}

  async start(user: User): Promise<VerificationStart> {
    const code = String(randomInt(1000000)).padStart(6, '0');
    const salt = randomBytes(16).toString('hex');
    const challenge = await this.challenges.manager.transaction(async manager => {
      const repository = manager.getRepository(AuthChallenge);
      await repository.createQueryBuilder()
        .delete()
        .where('kind = :kind AND payload ->> \'userId\' = :userId', {
          kind: 'email-verification', userId: user.id,
        })
        .execute();
      return repository.save(repository.create({
        kind: 'email-verification',
        payload: {
          userId: user.id,
          email: user.email,
          salt,
          digest: this.codeDigest(code, salt),
        },
        expiresAt: new Date(Date.now() + 300000),
        attempts: 5,
      }));
    });

    try {
      await this.gmail.sendEmailVerificationCode(user.email, code);
      return { challengeId: challenge.id, emailSent: true };
    } catch {
      return { challengeId: challenge.id, emailSent: false };
    }
  }

  async verify({ challengeId, code }: EmailCodeDto) {
    const verified = await this.challenges.manager.transaction(async manager => {
      const repository = manager.getRepository(AuthChallenge);
      const pending = await repository.findOne({
        where: {
          id: challengeId,
          kind: 'email-verification',
          expiresAt: MoreThan(new Date()),
          attempts: MoreThan(0),
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!pending) return false;

      const actual = Buffer.from(this.codeDigest(code, String(pending.payload.salt)), 'hex');
      const expected = Buffer.from(String(pending.payload.digest), 'hex');
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
        await repository.decrement({ id: pending.id }, 'attempts', 1);
        return false;
      }

      const user = await manager.findOne(User, {
        where: { id: String(pending.payload.userId) },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user || user.email !== pending.payload.email) return false;

      user.emailVerifiedAt = new Date();
      await manager.save(user);
      await repository.delete(pending.id);
      return true;
    });

    if (!verified) throw new UnauthorizedException('Código incorrecto o expirado');
    return { verified: true as const };
  }

  async resend(email: string) {
    const user = await this.users.findOne({
      where: { emailHmac: personalDataHmac(email, 'email') },
    });
    if (user && !user.emailVerifiedAt) await this.start(user);
    return { accepted: true as const };
  }

  private codeDigest(code: string, salt: string) {
    return createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET'))
      .update(`email-verification:${salt}:${code}`)
      .digest('hex');
  }
}