import {
  ConflictException,
  PayloadTooLargeException,
  type ArgumentsHost,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

function messageOf(exception: unknown): unknown {
  let body: { message: unknown } = { message: undefined };
  const json = (sent: { message: unknown }): void => {
    body = sent;
  };
  const response = { status: () => ({ json }) };
  const host = {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost;
  new AllExceptionsFilter().catch(exception, host);
  return body.message;
}

describe('AllExceptionsFilter', () => {
  it('never shows the English text of a library', () => {
    expect(messageOf(new ThrottlerException())).toBe(
      'Terlalu banyak percobaan. Tunggu 1 menit, lalu coba lagi.',
    );
    expect(messageOf(new PayloadTooLargeException('File too large'))).toBe(
      'Ukuran file melebihi batas maksimum',
    );
  });

  it('keeps our own messages', () => {
    expect(messageOf(new ConflictException('Ban sudah terpasang'))).toBe(
      'Ban sudah terpasang',
    );
  });
});
