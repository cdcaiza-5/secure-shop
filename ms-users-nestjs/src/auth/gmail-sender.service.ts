import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { randomBytes } from 'node:crypto';
import nodemailer from 'nodemailer';

function encodeBody(content: string): string {
  return Buffer.from(content, 'utf8').toString('base64').match(/.{1,76}/g)!.join('\r\n');
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!);
}

export interface OrderConfirmationEmail {
  orderId: string;
  total: string;
  payload: string;
  signature: string;
  keyId: string;
  algorithm: string;
  publicKeyUrl: string;
}

function orderConfirmationEmail(sender: string, recipient: string, data: OrderConfirmationEmail): string {
  const boundary = 'secureshop-' + randomBytes(16).toString('hex');
  const subject = Buffer.from(`SecureShop | Confirmación del pedido ${data.orderId}`).toString('base64');
  const plainText = [
    `Pedido: ${data.orderId}`,
    `Total: USD ${data.total}`,
    '',
    'Payload firmado (JSON exacto):',
    data.payload,
    '',
    `Firma ${data.algorithm} (base64url): ${data.signature}`,
    `Clave: ${data.keyId}`,
    `Clave pública: ${data.publicKeyUrl}`,
  ].join('\r\n');
  const html = `<!doctype html>
<html lang="es"><body style="font-family:Arial,sans-serif;color:#17213a">
  <h2>Confirmación del pedido</h2>
  <p>Pedido: <strong>${escapeHtml(data.orderId)}</strong></p>
  <p>Total: <strong>USD ${escapeHtml(data.total)}</strong></p>
  <p>La firma ${escapeHtml(data.algorithm)} permite comprobar que SecureShop emitió este pedido.</p>
  <p><a href="${escapeHtml(data.publicKeyUrl)}">Consultar la clave pública de verificación</a></p>
</body></html>`;
  return [
    `From: SecureShop <${sender}>`,
    `To: ${recipient}`,
    `Subject: =?UTF-8?B?${subject}?=`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBody(plainText),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBody(html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

function securityEmail(
  sender: string,
  recipient: string,
  value: string,
  reset = false,
  event?: string,
  registration = false,
): string {
  const boundary = 'secureshop-' + randomBytes(16).toString('hex');
  const title = event ?? (registration ? 'Verifica tu correo' : reset ? 'Contraseña restablecida' : 'Verifica tu inicio de sesión');
  const label = event ? 'Cambio registrado' : reset ? 'Tu nueva contraseña' : 'Tu código de verificación';
  const instruction = event
    ? 'Se registró un cambio en tu cuenta de SecureShop.'
    : registration
      ? 'Ingresa este código para activar tu cuenta de SecureShop.'
      : reset
        ? 'Usa esta contraseña para iniciar sesión en SecureShop.'
        : 'Ingresa este código en la pantalla de verificación de SecureShop.';
  const note = event ? 'Si reconoces esta actividad, puedes ignorar este correo.' : reset ? 'Cambia la contraseña desde tu perfil después de iniciar sesión.' : 'El código vence en <strong>5 minutos</strong> y solo se puede usar una vez.';
  const footer = event ? 'Si no reconoces el cambio, comunícate con el administrador de SecureShop.' : reset ? 'Si no solicitaste el restablecimiento, comunícate con el administrador de SecureShop.' : 'Si no solicitaste este código, puedes ignorar este correo.';
  const subject = Buffer.from('SecureShop | ' + (event ?? (registration ? 'Verificación de correo' : reset ? 'Contraseña restablecida' : 'Código de verificación'))).toString('base64');
  const plainText = [
    title,
    '',
    `${label}: ${value}`,
    '',
    note.replace(/<\/?strong>/g, ''),
    footer,
  ].join('\r\n');

  const html = `<!doctype html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:0;background-color:#f3f4f8;color:#17213a;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f3f4f8">
    <tr><td align="center" style="padding:32px 16px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0"
          style="max-width:520px;background-color:#ffffff;border:1px solid #e2e6f0;border-radius:16px">
        <tr><td style="padding:24px 28px;background-color:#29245f;border-radius:15px 15px 0 0;color:#ffffff;font-size:22px;font-weight:bold">
          SecureShop
        </td></tr>
        <tr><td style="padding:28px">
          <h1 style="margin:0 0 12px;font-size:25px;line-height:1.25;color:#17213a">${title}</h1>
          <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#46516a">
            ${instruction}
          </p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            <tr><td align="center" style="padding:18px 12px;background-color:#eeedff;border:1px solid #dedbff;border-radius:10px">
              <p style="margin:0 0 7px;color:#40378c;font-size:13px;font-weight:bold">${label}</p>
              <p style="margin:0;padding-left:5px;color:#312778;font-family:Consolas,'Courier New',monospace;font-size:${event ? 16 : reset ? 22 : 36}px;font-weight:bold;line-height:1.2;letter-spacing:${event ? 0 : reset ? 1 : 5}px;overflow-wrap:anywhere">${value}</p>
            </td></tr>
          </table>
          <p style="margin:18px 0 0;color:#46516a;font-size:14px;line-height:1.6">
            ${note}
          </p>
        </td></tr>
        <tr><td style="padding:17px 28px;border-top:1px solid #e2e6f0;color:#46516a;font-size:13px;line-height:1.6">
          ${footer}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return [
    `From: SecureShop <${sender}>`,
    `To: ${recipient}`,
    `Subject: =?UTF-8?B?${subject}?=`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBody(plainText),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBody(html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

@Injectable()
export class GmailSender {
  private readonly client: OAuth2Client;

  constructor(private readonly config: ConfigService) {
    this.client = new OAuth2Client({
      clientId: config.get<string>('GOOGLE_CLIENT_ID'),
      clientSecret: config.get<string>('GOOGLE_CLIENT_SECRET'),
    });
    this.client.setCredentials({ refresh_token: config.get<string>('GMAIL_REFRESH_TOKEN') });
  }

  async sendCode(email: string, code: string) {
    if (!/^\d{6}$/.test(code)) throw new ServiceUnavailableException('Código de correo inválido');
    return this.send(email, code, false);
  }

  async sendEmailVerificationCode(email: string, code: string) {
    if (!/^\d{6}$/.test(code)) throw new ServiceUnavailableException('Código de correo inválido');
    return this.send(email, code, false, undefined, true);
  }

  async sendResetPassword(email: string, password: string) {
    if (!/^[a-zA-Z0-9!@#%+=?_*-]{10,128}$/.test(password)) {
      throw new ServiceUnavailableException('No se pudo preparar la contraseña');
    }
    return this.send(email, password, true);
  }

  isConfigured(): boolean {
    return Boolean(this.config.get('SMTP_HOST') ||
      (this.config.get('GMAIL_SENDER_EMAIL') && this.config.get('GMAIL_REFRESH_TOKEN')));
  }

  sendAccountNotice(email: string, event: string) {
    const safeEvent = event.replace(/[<>&"']/g, '');
    return this.send(email, safeEvent, false, safeEvent);
  }

  async sendOrderConfirmation(email: string, data: OrderConfirmationEmail) {
    const sender = this.senderAddress();
    return this.deliver(email, orderConfirmationEmail(sender, email, data));
  }

  private senderAddress() {
    return this.config.get<string>('SMTP_FROM') ??
      this.config.get<string>('GMAIL_SENDER_EMAIL') ?? 'no-reply@secureshop.local';
  }

  private async send(email: string, value: string, reset: boolean, event?: string, registration = false) {
    const raw = securityEmail(this.senderAddress(), email, value, reset, event, registration);
    return this.deliver(email, raw);
  }

  private async deliver(email: string, raw: string) {
    if (/[\r\n]/.test(email)) {
      throw new ServiceUnavailableException('Destinatario de correo inválido');
    }

    const smtpHost = this.config.get<string>('SMTP_HOST');
    const sender = this.senderAddress();

    try {
      if (smtpHost) {
        const user = this.config.get<string>('SMTP_USER');
        const pass = this.config.get<string>('SMTP_PASS');
        const transport = nodemailer.createTransport({
          host: smtpHost,
          port: Number(this.config.get('SMTP_PORT') ?? 1025),
          secure: this.config.get('SMTP_SECURE') === 'true',
          auth: user && pass ? { user, pass } : undefined,
        });
        const info = await transport.sendMail({ envelope: { from: sender, to: email }, raw });
        return { messageId: info.messageId ?? null };
      }

      const gmailSender = this.config.get<string>('GMAIL_SENDER_EMAIL');
      if (!gmailSender || !this.config.get<string>('GMAIL_REFRESH_TOKEN')) {
        throw new Error('Transporte de correo no configurado');
      }
      const response = await this.client.request<{ id?: string }>({
        url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
        method: 'POST',
        data: { raw: Buffer.from(raw).toString('base64url') },
        timeout: 10000,
      });
      return { messageId: response.data.id ?? null };
    } catch {
      throw new ServiceUnavailableException('No se pudo enviar el correo. Intenta nuevamente más tarde');
    }
  }
}
