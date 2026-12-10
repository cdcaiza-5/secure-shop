import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';

import { Request, Response } from 'express';

type RequestWithId = Request & {
  requestId?: string;
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly nodeEnv = process.env.NODE_ENV ?? 'production') {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();

    const response = ctx.getResponse<Response>();

    const request = ctx.getRequest<RequestWithId>();

    const isHttpException = exception instanceof HttpException;

    const status = isHttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;

    let message: string | string[] = 'Internal server error';
    const details: Record<string, unknown> = {};

    if (isHttpException) {
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (
        typeof exceptionResponse === 'object' &&
        exceptionResponse !== null
      ) {
        if ('message' in exceptionResponse) {
          message = (
            exceptionResponse as {
              message: string | string[];
            }
          ).message;
        }
        for (const key of ['code', 'email', 'challengeId', 'emailSent', 'retryAfterSeconds']) {
          if (key in exceptionResponse) {
            details[key] = (exceptionResponse as Record<string, unknown>)[key];
          }
        }
      }
    }

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${request.method} ${request.path} requestId=${request.requestId ?? 'sin-id'}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    if (this.nodeEnv === 'production') {
      message = this.publicMessage(status);

      // Keep only fields needed by the existing email verification flow.
      // In particular, do not echo personal data such as an email address.
      for (const key of Object.keys(details)) {
        if (!['code', 'challengeId', 'emailSent', 'retryAfterSeconds'].includes(key)) {
          delete details[key];
        }
      }
    }

    response.status(status).json({
      statusCode: status,
      message,
      ...details,
      timestamp: new Date().toISOString(),
      path: this.nodeEnv === 'production' ? request.path : request.url,
      requestId: request.requestId,
    });
  }

  private publicMessage(status: number): string {
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) return 'Internal server error';

    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'Solicitud inválida';
      case HttpStatus.UNAUTHORIZED:
        return 'No autenticado';
      case HttpStatus.FORBIDDEN:
        return 'Solicitud no autorizada';
      case HttpStatus.NOT_FOUND:
        return 'Recurso no encontrado';
      case HttpStatus.CONFLICT:
        return 'Conflicto en la solicitud';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'Demasiadas solicitudes';
      default:
        return status >= 400 && status < 500
          ? 'Solicitud rechazada'
          : 'Error en la solicitud';
    }
  }
}
