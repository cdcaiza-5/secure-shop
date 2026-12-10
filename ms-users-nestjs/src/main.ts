import {
  ClassSerializerInterceptor,
  Logger,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions/all-exceptions.filter.js';
import { MaskingConsoleLogger } from './common/logging/masking-console-logger.js';
import { readFileSync } from 'node:fs';
import { parseTrustedProxies } from './config/trusted-proxies.js';

function httpsOptions() {
  if (process.env.MTLS_ENABLED !== 'true') return undefined;
  const keyFile = process.env.TLS_KEY_FILE;
  const certFile = process.env.TLS_CERT_FILE;
  const caFile = process.env.TLS_CA_FILE;
  if (!keyFile || !certFile || !caFile) {
    throw new Error('MTLS_ENABLED requiere TLS_KEY_FILE, TLS_CERT_FILE y TLS_CA_FILE');
  }
  return {
    key: readFileSync(keyFile),
    cert: readFileSync(certFile),
    ca: readFileSync(caFile),
    requestCert: true,
    rejectUnauthorized: true,
  };
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    httpsOptions: httpsOptions(),
  });
  app.useLogger(new MaskingConsoleLogger({ json: true }));
  app.flushLogs();
  const logger = new Logger('Bootstrap');
  const config = app.get(ConfigService);
  const nodeEnv = config.get<string>('NODE_ENV');

  /*
   * Encabezados HTTP de seguridad.
   */
  app.useSecurityHeaders();

  /*
   * Solamente confiar en un proxy
   * expresamente configurado.
   */
  const trustProxy = parseTrustedProxies(config.get<string>('TRUST_PROXY'));

  if (trustProxy.length > 0) {
    app.set('trust proxy', trustProxy);
  }

  /*
   * CORS restrictivo.
   */
  const origins = config
    .getOrThrow<string>('CORS_ORIGINS')
    .split(',')
    .map((origin) => origin.trim());

  app.enableCors({
    origin: origins,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Accept', 'Authorization', 'X-Request-Id'],
    credentials: false,
    maxAge: 86400,
  });

  /*
   * Rechazar propiedades no declaradas.
   */
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      transform: true,
      validationError: {
        target: false,
        value: false,
      },
      disableErrorMessages: nodeEnv === 'production',
    }),
  );

  /*
   * Defensa adicional para campos
   * @Exclude().
   */
  app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));
  app.useGlobalFilters(new AllExceptionsFilter(nodeEnv));

  /*
   * /api/v1/...
   */
  app.setGlobalPrefix('api');

  app.enableVersioning({
    type: VersioningType.URI,

    defaultVersion: '1',
  });

  /*
   * Swagger solo en desarrollo.
   */
  if (nodeEnv !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('User Service')
      .setDescription('Microservicio de usuarios y roles')
      .setVersion('1.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document);
  }

  app.enableShutdownHooks();
  const port = config.get<number>('PORT') ?? 3001;
  await app.listen(port);
  logger.log(`User Service: http://localhost:${port}/api/v1`);
  if (nodeEnv !== 'production') {
    logger.log(`Swagger: http://localhost:${port}/docs`);
    logger.log(`Login: http://localhost:${port}/api/v1/auth/login`);
    logger.log(`Health: http://localhost:${port}/api/v1/health`);
  }
}

await bootstrap();
