import { Module } from '@nestjs/common';
import { GmailSender } from '../auth/gmail-sender.service.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserNotices } from './user-notices.service.js';
import { UserEmailNotice } from './entities/user-email-notice.entity.js';
import { User } from './entities/user.entity.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthChallenge } from '../auth/auth-challenge.entity.js';
import { EmailVerificationService } from '../auth/email-verification.service.js';
import { PersonalDataMigrationService } from '../database/personal-data-migration.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([User, UserEmailNotice, AuthChallenge]), AuditModule],
  controllers: [UsersController],
  providers: [
    UsersService,
    GmailSender,
    UserNotices,
    EmailVerificationService,
    PersonalDataMigrationService,
  ],
  exports: [UsersService, GmailSender, UserNotices, EmailVerificationService],
})
export class UsersModule {}
