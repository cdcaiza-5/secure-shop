import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { AuditLog } from './audit-log.entity.js';

export const AUDIT_TRIGGER_SQL = `
  CREATE OR REPLACE FUNCTION secureshop_audit_append_only()
  RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    RAISE EXCEPTION 'audit_log es de solo escritura';
  END;
  $$;

  DROP TRIGGER IF EXISTS trg_audit_log_append_only ON audit_log;
  CREATE TRIGGER trg_audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION secureshop_audit_append_only();

  DROP TRIGGER IF EXISTS trg_audit_log_no_truncate ON audit_log;
  CREATE TRIGGER trg_audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION secureshop_audit_append_only();

  ALTER TABLE audit_log ENABLE ALWAYS TRIGGER trg_audit_log_append_only;
  ALTER TABLE audit_log ENABLE ALWAYS TRIGGER trg_audit_log_no_truncate;
`;

export interface AuditActor {
  userId: string;
  username: string;
}

export interface AuditEntry {
  actor?: AuditActor | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

@Injectable()
export class AuditService implements OnApplicationBootstrap {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async onApplicationBootstrap() {
    await this.dataSource.query(AUDIT_TRIGGER_SQL);
  }

  record(manager: EntityManager, entry: AuditEntry) {
    return manager.insert(AuditLog, {
      actorUserId: entry.actor?.userId ?? null,
      actorUsername: entry.actor?.username ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      beforeData: entry.before ?? null,
      afterData: entry.after ?? null,
    });
  }
}