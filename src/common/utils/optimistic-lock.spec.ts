import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { claimVersion, staleDataMessage } from './optimistic-lock.js';

describe('claimVersion', () => {
  it('checks nothing without an expected version', async () => {
    const claim = vi.fn();
    await claimVersion(undefined, 'Data truk', claim);
    expect(claim).not.toHaveBeenCalled();
  });

  it('passes the expected version as a Date and accepts one claimed row', async () => {
    const claim = vi.fn().mockResolvedValue({ count: 1 });
    await claimVersion('2026-12-17T05:30:00.123Z', 'Data truk', claim);
    expect(claim).toHaveBeenCalledWith(new Date('2026-12-17T05:30:00.123Z'));
  });

  it('refuses with 409 when the row changed meanwhile', async () => {
    const claim = vi.fn().mockResolvedValue({ count: 0 });
    const error: unknown = await claimVersion(
      '2026-12-17T05:30:00.123Z',
      'Data truk',
      claim,
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    const message = staleDataMessage('Data truk');
    expect((error as ConflictException).getResponse()).toEqual({
      message,
      errors: [{ field: 'expectedUpdatedAt', message }],
    });
  });
});
