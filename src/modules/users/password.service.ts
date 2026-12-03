import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';

/**
 * Password hashing with argon2id (Artenu v2.3 §10.3).
 * Parameters follow the OWASP minimum for argon2id (19 MiB, t=2, p=1).
 */
@Injectable()
export class PasswordService {
  private static readonly OPTIONS = {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  } as const;

  private dummyHash: Promise<string> | null = null;

  hash(password: string): Promise<string> {
    return argon2.hash(password, PasswordService.OPTIONS);
  }

  /**
   * Verifies a password. When the user does not exist (`hash` is null) a dummy
   * hash is still checked, so an unknown email takes as long as a wrong password
   * and the response time does not reveal which emails are registered.
   */
  async verify(
    password: string,
    hash: string | null | undefined,
  ): Promise<boolean> {
    const target = hash ?? (await this.getDummyHash());
    try {
      const valid = await argon2.verify(target, password);
      return Boolean(hash) && valid;
    } catch {
      return false;
    }
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= this.hash('dummy-password-for-timing-safety');
    return this.dummyHash;
  }
}
