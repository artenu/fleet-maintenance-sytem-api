import { createHash } from 'node:crypto';
import type { ReadStream } from 'node:fs';
import { extname } from 'node:path';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Attachment, Prisma } from '../../generated/prisma/client.js';
import {
  AttachmentCategory,
  AttachmentEntityType,
  UserRole,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { FieldError } from '../../common/pipes/validation.pipe.js';
import { canSeePrices } from '../../common/access/prices.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import {
  CATEGORY_RULES,
  allowedExtensions,
  deriveUrlKey,
  extensionMatches,
  sanitizeFileName,
  signAttachment,
  sniffMimeType,
  storedExtension,
  verifyAttachmentSignature,
} from './attachment-rules.js';
import type { AttachmentResponseDto } from './dto/attachment.dto.js';
import { FileStorageService } from './file-storage.service.js';

type Db = Prisma.TransactionClient | PrismaService;

/** Signed file URLs live one hour; responses always carry a fresh one. */
export const ATTACHMENT_URL_TTL_SECONDS = 3600;
/** Uploads that no action claimed within this window are deleted. */
export const STAGED_RETENTION_MS = 24 * 60 * 60 * 1000;
const PURGE_INTERVAL_MS = 60 * 60 * 1000;

export interface UploadedFile {
  originalname: string;
  buffer: Buffer;
  size: number;
}

const FINANCE_ONLY_CATEGORIES: AttachmentCategory[] = [
  AttachmentCategory.SUPPLIER_INVOICE_DOCUMENT,
  AttachmentCategory.PAYMENT_PROOF,
  AttachmentCategory.TIRE_SALE_PROOF,
];

export interface ClaimRequest {
  ids: string[];
  categories: AttachmentCategory[];
  entityType: AttachmentEntityType;
  entityId: string;
  actor: AuthUser;
  /** DTO field name used in 422 errors */
  field?: string;
}

export interface SignedFile {
  stream: ReadStream;
  mimeType: string;
  originalName: string;
  sizeBytes: number;
}

/**
 * Two-step upload: POST /attachments stores the file STAGED (owned by the uploader),
 * then the business action (inspection, override, BAP) claims it inside its own
 * transaction. Files are read through short-lived signed URLs so `<img src>` works
 * without an Authorization header.
 */
@Injectable()
export class AttachmentsService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(AttachmentsService.name);
  private readonly prisma: PrismaService;
  private readonly storage: FileStorageService;
  private readonly auditLogs: AuditLogsService;
  private readonly urlKey: Buffer;
  private readonly runPurge: boolean;
  private purgeTimer: NodeJS.Timeout | null = null;

  constructor(
    prisma: PrismaService,
    storage: FileStorageService,
    auditLogs: AuditLogsService,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.prisma = prisma;
    this.storage = storage;
    this.auditLogs = auditLogs;
    this.urlKey = deriveUrlKey(
      config.get('JWT_ACCESS_SECRET', { infer: true }),
    );
    this.runPurge = config.get('NODE_ENV', { infer: true }) !== 'test';
  }

  onApplicationBootstrap(): void {
    if (!this.runPurge) {
      return;
    }
    this.purgeTimer = setInterval(() => {
      this.purgeStaleStaged().catch((error: unknown) =>
        this.logger.error(error),
      );
    }, PURGE_INTERVAL_MS);
    this.purgeTimer.unref();
  }

  onApplicationShutdown(): void {
    if (this.purgeTimer) {
      clearInterval(this.purgeTimer);
    }
  }

  // ---------------------------------------------------------------- upload

  async upload(
    file: UploadedFile | undefined,
    category: AttachmentCategory,
    actor: AuthUser,
    ip: string | null,
  ): Promise<AttachmentResponseDto> {
    if (!file || file.size === 0) {
      throw this.invalid('file', 'File wajib diunggah');
    }
    const rule = CATEGORY_RULES[category];
    const mime = sniffMimeType(file.buffer);
    const originalName = sanitizeFileName(file.originalname);
    if (
      !mime ||
      !rule.mimeTypes.includes(mime) ||
      !extensionMatches(mime, extname(originalName))
    ) {
      throw this.invalid(
        'file',
        `${rule.label} harus berformat ${allowedExtensions(category).join('/')}`,
      );
    }

    const storedName = await this.storage.save(
      file.buffer,
      storedExtension(mime),
    );
    let row: Attachment;
    try {
      row = await this.prisma.attachment.create({
        data: {
          category,
          originalName,
          storedName,
          mimeType: mime,
          sizeBytes: file.size,
          checksumSha256: createHash('sha256')
            .update(file.buffer)
            .digest('hex'),
          uploadedByUserId: actor.id,
          uploadedByName: actor.name,
        },
      });
    } catch (error) {
      await this.storage.remove(storedName);
      throw error;
    }
    await this.auditLogs.record({
      action: 'attachment.upload',
      actor,
      targetType: 'attachment',
      targetId: row.id,
      metadata: { category, sizeBytes: file.size, mimeType: mime },
      ipAddress: ip,
    });
    return this.toResponse(row);
  }

  // ---------------------------------------------------------------- claim (called by business actions)

  /**
   * Links the caller's own staged uploads to an entity, inside the caller's transaction.
   * Every id must exist, be unused, be uploaded by the actor and have an allowed category.
   */
  async claim(
    tx: Prisma.TransactionClient,
    request: ClaimRequest,
  ): Promise<void> {
    const ids = [...new Set(request.ids)];
    if (ids.length === 0) {
      return;
    }
    const field = request.field ?? 'attachmentIds';
    const rows = await tx.attachment.findMany({
      where: { id: { in: ids }, deletedAt: null },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const errors: FieldError[] = ids.flatMap((id, index): FieldError[] => {
      const row = byId.get(id);
      const at = `${field}.${index}`;
      if (!row) {
        return [
          {
            field: at,
            message: 'Lampiran tidak ditemukan atau sudah kedaluwarsa',
          },
        ];
      }
      if (row.entityId !== null) {
        return [{ field: at, message: 'Lampiran sudah dipakai di data lain' }];
      }
      if (row.uploadedByUserId !== request.actor.id) {
        return [
          {
            field: at,
            message: 'Lampiran harus diunggah oleh akun Anda sendiri',
          },
        ];
      }
      if (!request.categories.includes(row.category)) {
        return [
          {
            field: at,
            message: `Kategori lampiran harus ${request.categories.join(' / ')} (bukan ${row.category})`,
          },
        ];
      }
      return [];
    });
    if (errors.length > 0) {
      throw new UnprocessableEntityException({
        message: 'Lampiran tidak valid',
        errors,
      });
    }
    const { count } = await tx.attachment.updateMany({
      where: { id: { in: ids }, entityId: null, deletedAt: null },
      data: {
        entityType: request.entityType,
        entityId: request.entityId,
        linkedAt: new Date(),
      },
    });
    if (count !== ids.length) {
      throw new ConflictException(
        'Lampiran baru saja dipakai oleh proses lain, silakan ulangi',
      );
    }
  }

  async count(
    db: Db,
    entityType: AttachmentEntityType,
    entityId: string,
    category: AttachmentCategory,
  ): Promise<number> {
    return db.attachment.count({
      where: { entityType, entityId, category, deletedAt: null },
    });
  }

  // ---------------------------------------------------------------- read

  async listFor(
    entityType: AttachmentEntityType,
    entityIds: string[],
  ): Promise<Map<string, AttachmentResponseDto[]>> {
    const result = new Map<string, AttachmentResponseDto[]>();
    if (entityIds.length === 0) {
      return result;
    }
    const rows = await this.prisma.attachment.findMany({
      where: {
        entityType,
        entityId: { in: [...new Set(entityIds)] },
        deletedAt: null,
      },
      orderBy: { createdAt: 'asc' },
    });
    for (const row of rows) {
      const key = row.entityId ?? '';
      result.set(key, [...(result.get(key) ?? []), this.toResponse(row)]);
    }
    return result;
  }

  async list(
    entityType: AttachmentEntityType,
    entityId: string,
  ): Promise<AttachmentResponseDto[]> {
    return (await this.listFor(entityType, [entityId])).get(entityId) ?? [];
  }

  /** Metadata + fresh URL. A staged upload is visible to its uploader only. */
  async findOne(id: string, actor: AuthUser): Promise<AttachmentResponseDto> {
    const row = await this.getOrThrow(id);
    const ownUpload = row.uploadedByUserId === actor.id;
    if (row.entityId === null && !ownUpload && actor.role !== UserRole.ADMIN) {
      throw new NotFoundException('Lampiran tidak ditemukan');
    }
    // invoices and payment proofs show amounts: Admin & Finance only
    if (
      FINANCE_ONLY_CATEGORIES.includes(row.category) &&
      !ownUpload &&
      !canSeePrices(actor)
    ) {
      throw new NotFoundException('Lampiran tidak ditemukan');
    }
    return this.toResponse(row);
  }

  async openSigned(
    id: string,
    expires: number,
    signature: string,
  ): Promise<SignedFile> {
    if (
      !verifyAttachmentSignature(
        this.urlKey,
        id,
        expires,
        signature,
        Math.floor(Date.now() / 1000),
      )
    ) {
      throw new ForbiddenException(
        'Tautan file tidak valid atau sudah kedaluwarsa',
      );
    }
    const row = await this.getOrThrow(id);
    return {
      stream: await this.storage.open(row.storedName),
      mimeType: row.mimeType,
      originalName: row.originalName,
      sizeBytes: row.sizeBytes,
    };
  }

  // ---------------------------------------------------------------- delete

  /** Cancels an unused upload (uploader or admin). Linked files are evidence and stay. */
  async removeStaged(
    id: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<void> {
    const row = await this.getOrThrow(id);
    if (row.uploadedByUserId !== actor.id && actor.role !== UserRole.ADMIN) {
      throw new NotFoundException('Lampiran tidak ditemukan');
    }
    if (row.entityId !== null) {
      throw new ConflictException(
        'Lampiran sudah dipakai sebagai bukti dan tidak dapat dihapus',
      );
    }
    await this.hardDelete(row);
    await this.auditLogs.record({
      action: 'attachment.delete',
      actor,
      targetType: 'attachment',
      targetId: id,
      ipAddress: ip,
    });
  }

  /** For owners that allow edits (e.g. a BAP still in DRAFT); the caller checks that state. */
  async removeLinked(
    id: string,
    entityType: AttachmentEntityType,
    entityId: string,
    actor: AuthUser,
    ip: string | null,
  ): Promise<void> {
    const row = await this.getOrThrow(id);
    if (row.entityType !== entityType || row.entityId !== entityId) {
      throw new NotFoundException('Lampiran tidak ditemukan');
    }
    await this.hardDelete(row);
    await this.auditLogs.record({
      action: 'attachment.delete',
      actor,
      targetType: 'attachment',
      targetId: id,
      metadata: { entityType, entityId },
      ipAddress: ip,
    });
  }

  /** Deletes uploads nobody claimed within STAGED_RETENTION_MS. Returns how many. */
  async purgeStaleStaged(now = new Date()): Promise<number> {
    const stale = await this.prisma.attachment.findMany({
      where: {
        entityId: null,
        createdAt: { lt: new Date(now.getTime() - STAGED_RETENTION_MS) },
      },
      take: 500,
    });
    for (const row of stale) {
      await this.hardDelete(row);
    }
    if (stale.length > 0) {
      this.logger.log(`Purged ${stale.length} unclaimed upload(s)`);
    }
    return stale.length;
  }

  // ---------------------------------------------------------------- internals

  toResponse(row: Attachment): AttachmentResponseDto {
    const expires = Math.floor(Date.now() / 1000) + ATTACHMENT_URL_TTL_SECONDS;
    const signature = signAttachment(this.urlKey, row.id, expires);
    return {
      id: row.id,
      category: row.category,
      entityType: row.entityType,
      entityId: row.entityId,
      originalName: row.originalName,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      url: `/api/v1/attachments/${row.id}/file?expires=${expires}&signature=${signature}`,
      urlExpiresAt: new Date(expires * 1000),
      uploadedByName: row.uploadedByName,
      createdAt: row.createdAt,
    };
  }

  private async getOrThrow(id: string): Promise<Attachment> {
    const row = await this.prisma.attachment.findFirst({
      where: { id, deletedAt: null },
    });
    if (!row) {
      throw new NotFoundException('Lampiran tidak ditemukan');
    }
    return row;
  }

  private async hardDelete(row: Attachment): Promise<void> {
    await this.prisma.attachment.delete({ where: { id: row.id } });
    await this.storage.remove(row.storedName);
  }

  private invalid(
    field: string,
    message: string,
  ): UnprocessableEntityException {
    return new UnprocessableEntityException({
      message,
      errors: [{ field, message }],
    });
  }
}
