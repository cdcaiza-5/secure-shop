import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { encryptedJsonTransformer } from '../security/personal-data-crypto.js';

@Entity('auth_challenges')
export class AuthChallenge {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 20 })
  kind!: 'google-state' | 'google-login' | 'email-code' | 'email-verification';

  @Column({ type: 'jsonb', transformer: encryptedJsonTransformer('auth_challenges.payload') })
  payload!: Record<string, string | number>;

  @Index()
  @Column({ type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ type: 'integer', default: 5 })
  attempts!: number;
}
