import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  AttachmentCategory,
  AttachmentEntityType,
} from '../../generated/prisma/enums.js';

export type AllowedMime = 'image/jpeg' | 'image/png' | 'application/pdf';

/** Artenu v2.3 §12.3 whitelist: the file content decides the type, the extension must agree. */
const EXTENSIONS: Record<AllowedMime, readonly string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'application/pdf': ['.pdf'],
};

const PHOTO: readonly AllowedMime[] = ['image/jpeg', 'image/png'];

interface CategoryRule {
  entityType: AttachmentEntityType;
  mimeTypes: readonly AllowedMime[];
  label: string;
}

export const CATEGORY_RULES: Record<AttachmentCategory, CategoryRule> = {
  TIRE_PHOTO: {
    entityType: AttachmentEntityType.TIRE,
    mimeTypes: PHOTO,
    label: 'Foto kondisi ban',
  },
  TIRE_INSPECTION_PHOTO: {
    entityType: AttachmentEntityType.TIRE_INSPECTION,
    mimeTypes: PHOTO,
    label: 'Foto bukti inspeksi ban',
  },
  TIRE_OVERRIDE_PHOTO: {
    entityType: AttachmentEntityType.TIRE_EVENT,
    mimeTypes: PHOTO,
    label: 'Foto bukti toleransi mekanik',
  },
  BAP_DRIVER_PHOTO: {
    entityType: AttachmentEntityType.VEHICLE_INSPECTION,
    mimeTypes: PHOTO,
    label: 'Foto pengemudi di depan unit',
  },
  BAP_DOCUMENT: {
    entityType: AttachmentEntityType.VEHICLE_INSPECTION,
    mimeTypes: [...PHOTO, 'application/pdf'],
    label: 'Dokumen BAP',
  },
  DELIVERY_ORDER_DOCUMENT: {
    entityType: AttachmentEntityType.GOODS_RECEIPT,
    mimeTypes: [...PHOTO, 'application/pdf'],
    label: 'Foto / scan DO (surat jalan)',
  },
  SUPPLIER_INVOICE_DOCUMENT: {
    entityType: AttachmentEntityType.SUPPLIER_INVOICE,
    mimeTypes: [...PHOTO, 'application/pdf'],
    label: 'Tagihan / Faktur Pajak supplier',
  },
  PAYMENT_PROOF: {
    entityType: AttachmentEntityType.SUPPLIER_PAYMENT,
    mimeTypes: [...PHOTO, 'application/pdf'],
    label: 'Bukti pembayaran',
  },
  TIRE_SALE_PROOF: {
    entityType: AttachmentEntityType.TIRE_EVENT,
    mimeTypes: [...PHOTO, 'application/pdf'],
    label: 'Bukti penjualan ban',
  },
};

/** Detects JPEG / PNG / PDF from the first bytes; anything else is rejected. */
export function sniffMimeType(buffer: Buffer): AllowedMime | null {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (
    buffer.length >= png.length &&
    png.every((byte, i) => buffer[i] === byte)
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 5 &&
    buffer.subarray(0, 5).toString('latin1') === '%PDF-'
  ) {
    return 'application/pdf';
  }
  return null;
}

export function extensionMatches(
  mime: AllowedMime,
  extension: string,
): boolean {
  return EXTENSIONS[mime].includes(extension.toLowerCase());
}

export function storedExtension(mime: AllowedMime): string {
  return EXTENSIONS[mime][0];
}

export function allowedExtensions(category: AttachmentCategory): string[] {
  return CATEGORY_RULES[category].mimeTypes.flatMap((mime) => EXTENSIONS[mime]);
}

/** Keeps only the base name, without control characters, at most 200 characters. */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // oxlint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (clean || 'file').slice(-200);
}

// ---------------------------------------------------------------- signed URLs

/** Separate key per purpose, derived from the app secret (never the JWT signing key itself). */
export function deriveUrlKey(appSecret: string): Buffer {
  return createHmac('sha256', appSecret)
    .update('fms:attachment-url:v1')
    .digest();
}

export function signAttachment(
  key: Buffer,
  id: string,
  expiresAtSeconds: number,
): string {
  return createHmac('sha256', key)
    .update(`${id}.${expiresAtSeconds}`)
    .digest('base64url');
}

/** True when the signature is ours and not expired (`nowSeconds` injected for tests). */
export function verifyAttachmentSignature(
  key: Buffer,
  id: string,
  expiresAtSeconds: number,
  signature: string,
  nowSeconds: number,
): boolean {
  if (
    !Number.isSafeInteger(expiresAtSeconds) ||
    expiresAtSeconds < nowSeconds
  ) {
    return false;
  }
  const expected = Buffer.from(signAttachment(key, id, expiresAtSeconds));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
