import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { AUDIT_TRIGGER_SQL } from '../audit/audit.service.js';
import {
  decryptPersonalValue,
  encryptPersonalValue,
  isEncrypted,
  personalDataHmac,
} from '../security/personal-data-crypto.js';

interface UserRow {
  id: string;
  cedula: string;
  nombres: string;
  apellidos: string;
  fecha_nacimiento: string | Date;
  email: string;
  telefono: string;
  google_sub: string | null;
  cedula_hmac: string | null;
}

@Injectable()
export class PersonalDataMigrationService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PersonalDataMigrationService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async onApplicationBootstrap() {
    await this.dataSource.transaction(async manager => {
      await this.encryptUsers(manager);
      await this.encryptNotices(manager);
      await this.encryptChallenges(manager);
      await this.encryptAudit(manager);
    });
  }

  private async encryptUsers(manager: EntityManager) {
    const users: UserRow[] = await manager.query(`
      SELECT id, cedula, nombres, apellidos, fecha_nacimiento, email, telefono,
             google_sub, cedula_hmac
      FROM users
    `);

    for (const row of users) {
      const legacy = row.cedula_hmac === null;
      const cedula = this.plaintext(row.cedula, 'cedula');
      const nombres = this.plaintext(row.nombres, 'nombres');
      const apellidos = this.plaintext(row.apellidos, 'apellidos');
      const fechaNacimiento = this.plaintext(row.fecha_nacimiento, 'fecha_nacimiento');
      const email = this.plaintext(row.email, 'email');
      const telefono = this.plaintext(row.telefono, 'telefono');
      const googleSub = this.plaintext(row.google_sub, 'google_sub');

      await manager.query(`
        UPDATE users SET
          cedula = $1,
          nombres = $2,
          apellidos = $3,
          fecha_nacimiento = $4,
          email = $5,
          telefono = $6,
          google_sub = $7,
          cedula_hmac = $8,
          email_hmac = $9,
          telefono_hmac = $10,
          google_sub_hmac = $11,
          email_verified_at = CASE
            WHEN $12 THEN COALESCE(email_verified_at, NOW())
            ELSE email_verified_at
          END
        WHERE id = $13
      `, [
        this.ciphertext(cedula, 'cedula'),
        this.ciphertext(nombres, 'nombres'),
        this.ciphertext(apellidos, 'apellidos'),
        this.ciphertext(fechaNacimiento, 'fecha_nacimiento'),
        this.ciphertext(email, 'email'),
        this.ciphertext(telefono, 'telefono'),
        this.ciphertext(googleSub, 'google_sub'),
        personalDataHmac(cedula!, 'cedula'),
        personalDataHmac(email!, 'email'),
        personalDataHmac(telefono!, 'telefono'),
        googleSub ? personalDataHmac(googleSub, 'googleSub') : null,
        legacy,
        row.id,
      ]);
    }
  }

  private async encryptNotices(manager: EntityManager) {
    const notices: { id: string; email: string }[] = await manager.query(
      'SELECT id, email FROM user_email_notices',
    );
    for (const notice of notices) {
      if (isEncrypted(notice.email)) continue;
      await manager.query('UPDATE user_email_notices SET email = $1 WHERE id = $2', [
        encryptPersonalValue(notice.email, 'user_email_notices.email'),
        notice.id,
      ]);
    }
  }

  private async encryptChallenges(manager: EntityManager) {
    const challenges: { id: string; payload: unknown }[] = await manager.query(
      'SELECT id, payload FROM auth_challenges',
    );
    for (const challenge of challenges) {
      if (typeof challenge.payload === 'string' && isEncrypted(challenge.payload)) continue;
      const encrypted = encryptPersonalValue(JSON.stringify(challenge.payload), 'auth_challenges.payload');
      await manager.query(
        'UPDATE auth_challenges SET payload = to_jsonb($1::text) WHERE id = $2',
        [encrypted, challenge.id],
      );
    }
  }

  private async encryptAudit(manager: EntityManager) {
    const entries: { id: string; before_data: unknown; after_data: unknown }[] = await manager.query(
      'SELECT id, before_data, after_data FROM audit_log',
    );
    const pending = entries.filter(entry =>
      this.needsEncryption(entry.before_data) || this.needsEncryption(entry.after_data));
    if (!pending.length) return;

    await manager.query('DROP TRIGGER IF EXISTS trg_audit_log_append_only ON audit_log');
    await manager.query('DROP TRIGGER IF EXISTS trg_audit_log_no_truncate ON audit_log');

    for (const entry of pending) {
      await manager.query(
        `UPDATE audit_log SET before_data = to_jsonb($1::text), after_data = to_jsonb($2::text)
         WHERE id = $3`,
        [
          this.encryptJson(entry.before_data, 'audit_log.before_data'),
          this.encryptJson(entry.after_data, 'audit_log.after_data'),
          entry.id,
        ],
      );
    }

    await manager.query(AUDIT_TRIGGER_SQL);
    this.logger.log(`Se cifraron ${pending.length} registros de auditoría heredados`);
  }

  private plaintext(value: unknown, field: string): string | null {
    if (value === null || value === undefined) return null;
    const text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
    return isEncrypted(text) ? decryptPersonalValue(text, field) : text;
  }

  private ciphertext(value: string | null, field: string): string | null {
    return value === null ? null : encryptPersonalValue(value, field);
  }

  private needsEncryption(value: unknown): boolean {
    return value !== null && !(typeof value === 'string' && isEncrypted(value));
  }

  private encryptJson(value: unknown, field: string): string | null {
    if (value === null) return null;
    if (typeof value === 'string' && isEncrypted(value)) return value;
    return encryptPersonalValue(JSON.stringify(value), field);
  }
}