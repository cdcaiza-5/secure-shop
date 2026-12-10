import { ConsoleLogger, LogLevel } from '@nestjs/common';
import { maskSensitiveValue } from './sensitive-data-masker.js';

interface JsonLog {
  [key: string]: unknown;
  level: LogLevel;
  pid: number;
  timestamp: number;
  message: unknown;
  context?: string;
  stack?: unknown;
  error?: Record<string, unknown>;
  params?: Record<string, unknown>;
}

export class MaskingConsoleLogger extends ConsoleLogger {
  protected getJsonLogObject(
    message: unknown,
    options: {
      context: string;
      logLevel: LogLevel;
      writeStreamType?: 'stdout' | 'stderr';
      errorStack?: unknown;
      params?: Record<string, unknown>;
      error?: Error;
    },
  ): JsonLog {
    return maskSensitiveValue(super.getJsonLogObject(message, options)) as JsonLog;
  }
}