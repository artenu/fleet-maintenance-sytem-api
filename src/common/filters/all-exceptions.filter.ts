import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import type { FieldError } from '../pipes/validation.pipe.js';

interface ErrorBody {
  success: false;
  message: string;
  errors?: FieldError[];
}

const DEFAULT_MESSAGES: Partial<Record<number, string>> = {
  400: 'Permintaan tidak valid',
  401: 'Silakan login terlebih dahulu',
  403: 'Anda tidak memiliki akses untuk aksi ini',
  404: 'Data tidak ditemukan',
  409: 'Konflik dengan kondisi data saat ini',
  413: 'Ukuran file melebihi batas maksimum',
  422: 'Validasi gagal',
  429: 'Terlalu banyak percobaan. Tunggu 1 menit, lalu coba lagi.',
};

/** Their own text is English (multer "File too large", throttler "Too Many Requests"). */
const ALWAYS_DEFAULT_MESSAGE: number[] = [
  HttpStatus.PAYLOAD_TOO_LARGE,
  HttpStatus.TOO_MANY_REQUESTS,
];

/**
 * Global error format: `{ success: false, message, errors? }` (Artenu v2.3 §8.2).
 * Prisma constraint errors are mapped to 404/409; anything unknown is a generic 500
 * whose details only go to the log.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const { status, body } = this.toResponse(exception);
    if (status >= 500) {
      this.logger.error(
        exception instanceof Error ? exception.stack : exception,
      );
    }
    response.status(status).json(body);
  }

  private toResponse(exception: unknown): { status: number; body: ErrorBody } {
    if (exception instanceof HttpException) {
      return this.fromHttpException(exception);
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.fromPrismaError(exception);
    }
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: { success: false, message: 'Terjadi kesalahan pada server' },
    };
  }

  private fromHttpException(exception: HttpException): {
    status: number;
    body: ErrorBody;
  } {
    const status = exception.getStatus();
    const raw = exception.getResponse();
    const body: ErrorBody = {
      success: false,
      message: DEFAULT_MESSAGES[status] ?? exception.message,
    };
    if (typeof raw === 'string') {
      body.message = raw;
    } else if (typeof raw === 'object' && raw !== null) {
      const { message, errors } = raw as {
        message?: unknown;
        errors?: FieldError[];
      };
      if (typeof message === 'string') {
        body.message = message;
      } else if (Array.isArray(message) && message.length > 0) {
        body.message = String(message[0]);
      }
      if (Array.isArray(errors)) {
        body.errors = errors;
      }
    }
    if (status >= 500) {
      body.message = 'Terjadi kesalahan pada server';
    }
    if (ALWAYS_DEFAULT_MESSAGE.includes(status)) {
      body.message = DEFAULT_MESSAGES[status] ?? body.message;
    }
    return { status, body };
  }

  private fromPrismaError(error: Prisma.PrismaClientKnownRequestError): {
    status: number;
    body: ErrorBody;
  } {
    switch (error.code) {
      case 'P2002':
        return {
          status: HttpStatus.CONFLICT,
          body: {
            success: false,
            message: 'Data dengan nilai unik tersebut sudah ada',
          },
        };
      case 'P2003':
        return {
          status: HttpStatus.CONFLICT,
          body: {
            success: false,
            message: 'Data masih terhubung dengan data lain',
          },
        };
      case 'P2025':
        return {
          status: HttpStatus.NOT_FOUND,
          body: { success: false, message: 'Data tidak ditemukan' },
        };
      default:
        this.logger.error(`Prisma error ${error.code}: ${error.message}`);
        return {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          body: { success: false, message: 'Terjadi kesalahan pada server' },
        };
    }
  }
}
