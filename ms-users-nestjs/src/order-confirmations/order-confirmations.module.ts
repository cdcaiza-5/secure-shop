import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsersModule } from '../users/users.module.js';
import { OrderConfirmationEmail } from './entities/order-confirmation-email.entity.js';
import { OrderConfirmationsController } from './order-confirmations.controller.js';
import { OrderConfirmationsService } from './order-confirmations.service.js';
import { InternalServiceTokenGuard } from './internal-service-token.guard.js';

@Module({
  imports: [TypeOrmModule.forFeature([OrderConfirmationEmail]), UsersModule],
  controllers: [OrderConfirmationsController],
  providers: [OrderConfirmationsService, InternalServiceTokenGuard],
})
export class OrderConfirmationsModule {}