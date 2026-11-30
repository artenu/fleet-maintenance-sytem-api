import { PasswordService } from './password.service.js';

describe('PasswordService', () => {
  const service = new PasswordService();

  it('hashes with argon2id and verifies the right password only', async () => {
    const hash = await service.hash('Rahasia-Kuat-123');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    await expect(service.verify('Rahasia-Kuat-123', hash)).resolves.toBe(true);
    await expect(service.verify('salah', hash)).resolves.toBe(false);
  });

  it('returns false (after checking a dummy hash) when the user does not exist', async () => {
    await expect(service.verify('apa-saja', null)).resolves.toBe(false);
    await expect(service.verify('apa-saja', undefined)).resolves.toBe(false);
  });

  it('returns false for a malformed stored hash instead of throwing', async () => {
    await expect(service.verify('apa-saja', 'not-a-hash')).resolves.toBe(false);
  });
});
