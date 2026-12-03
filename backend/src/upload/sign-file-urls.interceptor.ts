import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs/operators';
import { signDeep } from './imagekit-sign';

/** 3 Dec 2026 (DPDP Part A): every ImageKit link leaving the API is a signed, expiring one. */
@Injectable()
export class SignFileUrlsInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(map((body) => (body && typeof body === 'object' ? signDeep(body) : body)));
  }
}
