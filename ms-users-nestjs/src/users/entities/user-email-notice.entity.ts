import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { personalDataTransformer } from '../../security/personal-data-crypto.js';

@Entity('user_email_notices')
export class UserEmailNotice {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text', transformer: personalDataTransformer('user_email_notices.email') })
  email!: string;

  @Column({ type: 'varchar', length: 120 })
  event!: string;

  @Index()
  @Column({ type: 'timestamptz' })
  nextAttempt!: Date;

  @Column({ type: 'integer', default: 0 })
  attempts!: number;
}
