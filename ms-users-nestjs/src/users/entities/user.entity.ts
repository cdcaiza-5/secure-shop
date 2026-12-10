import { Exclude } from 'class-transformer';
import type { Relation } from 'typeorm';

import {
  BeforeInsert,
  BeforeUpdate,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

import { UserRole } from '../../user-roles/entities/user-role.entity.js';
import { personalDataHmac, personalDataTransformer } from '../../security/personal-data-crypto.js';

@Entity({
  name: 'users',
})
@Index('UQ_users_username', ['username'], {
  unique: true,
})
@Index('UQ_users_cedula_hmac', ['cedulaHmac'], {
  unique: true,
})
@Index('UQ_users_email_hmac', ['emailHmac'], {
  unique: true,
})
@Index('UQ_users_telefono_hmac', ['telefonoHmac'], {
  unique: true,
})
@Index('UQ_users_google_sub_hmac', ['googleSubHmac'], {
  unique: true,
})
export class User {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text', transformer: personalDataTransformer('cedula') })
  cedula!: string;

  @Column({ name: 'cedula_hmac', type: 'varchar', length: 64, nullable: true, select: false })
  cedulaHmac!: string | null;

  @Column({ type: 'text', transformer: personalDataTransformer('nombres') })
  nombres!: string;

  @Column({ type: 'text', transformer: personalDataTransformer('apellidos') })
  apellidos!: string;

  @Column({
    name: 'fecha_nacimiento',
    type: 'text',
    transformer: personalDataTransformer('fecha_nacimiento'),
  })
  fechaNacimiento!: string;

  @Column({
    type: 'varchar',
    length: 50,
  })
  username!: string;

  @Column({ type: 'text', transformer: personalDataTransformer('email') })
  email!: string;

  @Column({ name: 'email_hmac', type: 'varchar', length: 64, nullable: true, select: false })
  emailHmac!: string | null;

  @Column({ type: 'text', transformer: personalDataTransformer('telefono') })
  telefono!: string;

  @Column({ name: 'telefono_hmac', type: 'varchar', length: 64, nullable: true, select: false })
  telefonoHmac!: string | null;

  @Column({ type: 'text', nullable: true, select: false })
  avatar!: string | null;

  @Exclude()
  @Column({
    name: 'google_sub',
    type: 'text',
    nullable: true,
    select: false,
    transformer: personalDataTransformer('google_sub'),
  })
  googleSub!: string | null;

  @Column({ name: 'google_sub_hmac', type: 'varchar', length: 64, nullable: true, select: false })
  googleSubHmac!: string | null;

  @Exclude()
  @Column({
    name: 'password',
    type: 'varchar',
    length: 255,
    select: false,
  })
  passwordHash!: string;

  @Column({
    type: 'boolean',
    default: true,
  })
  estado!: boolean;

  @Column({
    name: 'token_version',
    type: 'integer',
    default: 0,
  })
  tokenVersion!: number;

  @Column({ name: 'email_verified_at', type: 'timestamptz', nullable: true })
  emailVerifiedAt!: Date | null;

  @Column({ name: 'failed_login_attempts', type: 'integer', default: 0 })
  failedLoginAttempts!: number;

  @Column({ name: 'login_blocked_until', type: 'timestamptz', nullable: true })
  loginBlockedUntil!: Date | null;

  @Column({ name: 'last_login_failure_at', type: 'timestamptz', nullable: true })
  lastLoginFailureAt!: Date | null;

  @Exclude()
  @Column({ name: 'demo_seed_account', type: 'boolean', default: false })
  demoSeedAccount!: boolean;

  @VersionColumn({
    name: 'version',
  })
  version!: number;

  @CreateDateColumn({
    name: 'fecha_creacion',
    type: 'timestamp',
  })
  fechaCreacion!: Date;

  @UpdateDateColumn({
    name: 'fecha_actualizacion',
    type: 'timestamp',
  })
  fechaActualizacion!: Date;

  @DeleteDateColumn({
    name: 'fecha_eliminacion',
    type: 'timestamp',
    nullable: true,
  })
  fechaEliminacion!: Date | null;

  @OneToMany(() => UserRole, (userRole) => userRole.user)
  userRoles!: Relation<UserRole[]>;

  @BeforeInsert()
  @BeforeUpdate()
  syncPersonalDataHmacs() {
    if (this.cedula !== undefined) this.cedulaHmac = personalDataHmac(this.cedula, 'cedula');
    if (this.email !== undefined) this.emailHmac = personalDataHmac(this.email, 'email');
    if (this.telefono !== undefined) this.telefonoHmac = personalDataHmac(this.telefono, 'telefono');
    if (this.googleSub !== undefined) {
      this.googleSubHmac = this.googleSub ? personalDataHmac(this.googleSub, 'googleSub') : null;
    }
  }
}
