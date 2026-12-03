import { AttachmentCategory } from '../../generated/prisma/enums.js';
import {
  allowedExtensions,
  deriveUrlKey,
  extensionMatches,
  sanitizeFileName,
  signAttachment,
  sniffMimeType,
  verifyAttachmentSignature,
} from './attachment-rules.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const PDF = Buffer.from('%PDF-1.7\n');

describe('attachment rules', () => {
  it('detects the type from the content, not from the name', () => {
    expect(sniffMimeType(JPEG)).toBe('image/jpeg');
    expect(sniffMimeType(PNG)).toBe('image/png');
    expect(sniffMimeType(PDF)).toBe('application/pdf');
    expect(sniffMimeType(Buffer.from('GIF89a'))).toBeNull();
    expect(sniffMimeType(Buffer.from('<script>alert(1)</script>'))).toBeNull();
    expect(sniffMimeType(Buffer.alloc(0))).toBeNull();
  });

  it('requires the extension to agree with the content', () => {
    expect(extensionMatches('image/jpeg', '.JPG')).toBe(true);
    expect(extensionMatches('image/jpeg', '.jpeg')).toBe(true);
    expect(extensionMatches('image/jpeg', '.png')).toBe(false);
    expect(extensionMatches('application/pdf', '.jpg')).toBe(false);
  });

  it('photos only for photo categories; PDF only for the BAP document', () => {
    expect(allowedExtensions(AttachmentCategory.BAP_DRIVER_PHOTO)).toEqual([
      '.jpg',
      '.jpeg',
      '.png',
    ]);
    expect(allowedExtensions(AttachmentCategory.BAP_DOCUMENT)).toContain(
      '.pdf',
    );
  });

  it('keeps only a safe base file name', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('C:\\fakepath\\ban depan.jpg')).toBe(
      'ban depan.jpg',
    );
    expect(sanitizeFileName('a\u0000b.png')).toBe('ab.png');
    expect(sanitizeFileName('   ')).toBe('file');
  });

  it('signed URLs: valid until expiry, bound to the id, tamper-proof', () => {
    const key = deriveUrlKey('test-secret-at-least-32-characters-long');
    const signature = signAttachment(key, 'a1', 1_000);
    expect(verifyAttachmentSignature(key, 'a1', 1_000, signature, 999)).toBe(
      true,
    );
    expect(verifyAttachmentSignature(key, 'a1', 1_000, signature, 1_001)).toBe(
      false,
    );
    expect(verifyAttachmentSignature(key, 'a2', 1_000, signature, 999)).toBe(
      false,
    );
    expect(verifyAttachmentSignature(key, 'a1', 2_000, signature, 999)).toBe(
      false,
    );
    expect(
      verifyAttachmentSignature(key, 'a1', 1_000, `${signature}x`, 999),
    ).toBe(false);
    expect(
      verifyAttachmentSignature(
        deriveUrlKey('another-secret-of-at-least-32-chars!!'),
        'a1',
        1_000,
        signature,
        999,
      ),
    ).toBe(false);
  });
});
