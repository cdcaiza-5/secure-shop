import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { Public } from '../auth/decorators/public/public.decorator.js';
import { OrderConfirmationEmailDto } from './order-confirmation-email.dto.js';
import { OrderConfirmationsService } from './order-confirmations.service.js';
import { InternalServiceTokenGuard } from './internal-service-token.guard.js';

@Controller('internal/order-confirmations')
export class OrderConfirmationsController {
  constructor(private readonly service: OrderConfirmationsService) {}

  @Public()
  @UseGuards(InternalServiceTokenGuard)
  @Post('email')
  @HttpCode(HttpStatus.OK)
  send(@Body() dto: OrderConfirmationEmailDto) {
    return this.service.send(dto);
  }
}