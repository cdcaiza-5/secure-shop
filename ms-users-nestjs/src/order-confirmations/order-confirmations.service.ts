import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { GmailSender } from '../auth/gmail-sender.service.js';
import { UsersService } from '../users/users.service.js';
import { OrderConfirmationEmail } from './entities/order-confirmation-email.entity.js';
import { OrderConfirmationEmailDto } from './order-confirmation-email.dto.js';

@Injectable()
export class OrderConfirmationsService {
  constructor(
    @InjectRepository(OrderConfirmationEmail)
    private readonly emails: Repository<OrderConfirmationEmail>,
    private readonly users: UsersService,
    private readonly gmail: GmailSender,
  ) {}

  async send(dto: OrderConfirmationEmailDto) {
    const existing = await this.emails.findOneBy({ orderId: dto.orderId });
    if (existing) {
      if (existing.payloadSha256 !== dto.payloadSha256) {
        throw new ConflictException('La confirmación del pedido ya fue registrada');
      }
      return {
        messageId: existing.providerMessageId,
        acceptedAt: existing.createdAt,
        duplicate: true as const,
      };
    }

    const email = await this.users.findNotificationEmail(dto.userId);
    if (!email) throw new NotFoundException('Usuario destinatario no encontrado');

    const result = await this.gmail.sendOrderConfirmation(email, {
      orderId: dto.orderId,
      total: dto.total,
      payload: dto.payload,
      signature: dto.signature,
      keyId: dto.keyId,
      algorithm: dto.algorithm,
      publicKeyUrl: dto.publicKeyUrl,
    });
    const saved = await this.emails.save(this.emails.create({
      orderId: dto.orderId,
      userId: dto.userId,
      payloadSha256: dto.payloadSha256,
      providerMessageId: result.messageId,
    }));

    return {
      messageId: saved.providerMessageId,
      acceptedAt: saved.createdAt,
      duplicate: false as const,
    };
  }
}