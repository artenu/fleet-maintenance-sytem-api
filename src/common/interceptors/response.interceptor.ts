import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, type Observable } from 'rxjs';
import { RESPONSE_MESSAGE_KEY } from '../decorators/response-message.decorator.js';
import { Paginated, type PaginationMeta } from '../responses/paginated.js';

export interface SuccessResponse<T> {
  success: true;
  message: string;
  data: T;
  meta?: PaginationMeta;
}

/** Wraps every successful response: `{ success, message, data, meta? }` (Artenu v2.3 §8.2). */
@Injectable()
export class ResponseInterceptor<T>
  implements NestInterceptor<T, SuccessResponse<T | unknown[]>>
{
  private readonly reflector: Reflector;

  constructor(reflector: Reflector) {
    this.reflector = reflector;
  }

  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<SuccessResponse<T | unknown[]>> {
    const message =
      this.reflector.getAllAndOverride<string | undefined>(RESPONSE_MESSAGE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'Berhasil';

    return next.handle().pipe(
      map((result) => {
        if (result instanceof Paginated) {
          return {
            success: true as const,
            message,
            data: result.items as unknown[],
            meta: result.meta,
          };
        }
        return { success: true as const, message, data: result };
      }),
    );
  }
}
