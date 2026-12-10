import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { encryptedJsonTransformer } from '../security/personal-data-crypto.js';

@Entity({ name: 'audit_log' })
@Index('IDX_audit_log_entity', ['entityType', 'entityId'])
@Index('IDX_audit_log_actor', ['actorUserId'])
export class AuditLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId!: string | null;

  @Column({ name: 'actor_username', type: 'varchar', length: 50, nullable: true })
  actorUsername!: string | null;

  @Column({ type: 'varchar', length: 30 })
  action!: string;

  @Column({ name: 'entity_type', type: 'varchar', length: 50 })
  entityType!: string;

  @Column({ name: 'entity_id', type: 'varchar', length: 100 })
  entityId!: string;

  @Column({
    name: 'before_data',
    type: 'jsonb',
    nullable: true,
    transformer: encryptedJsonTransformer('audit_log.before_data'),
  })
  beforeData!: object | null;

  @Column({
    name: 'after_data',
    type: 'jsonb',
    nullable: true,
    transformer: encryptedJsonTransformer('audit_log.after_data'),
  })
  afterData!: object | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}