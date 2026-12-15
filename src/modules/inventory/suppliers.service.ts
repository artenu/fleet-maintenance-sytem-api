import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Supplier } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { canSeePrices, canWritePrices } from '../../common/access/prices.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type {
  CreateSupplierDto,
  SupplierResponseDto,
  UpdateSupplierDto,
} from './dto/supplier.dto.js';
import {
  isBankAccountComplete,
  type BankAccount,
} from './rules/supplier-rules.js';
import { findSupplierByName } from './supplier-lookup.js';

/** Where the money goes: only Admin Sistem & Finance may set these */
const PAYMENT_FIELDS = [
  'paymentTermDays',
  'taxNumber',
  'bankName',
  'bankAccountNumber',
  'bankAccountHolder',
] as const;

const BANK_FIELDS = [
  'bankName',
  'bankAccountNumber',
  'bankAccountHolder',
] as const;

/** undefined = leave as is, empty text = clear */
function textOrNull(value: string | undefined): string | null | undefined {
  return value === undefined ? undefined : value || null;
}

function toData(dto: UpdateSupplierDto) {
  return {
    name: dto.name,
    categories: dto.categories,
    contactName: textOrNull(dto.contactName),
    phone: textOrNull(dto.phone),
    address: textOrNull(dto.address),
    notes: textOrNull(dto.notes),
    paymentTermDays: dto.paymentTermDays,
    taxNumber: textOrNull(dto.taxNumber),
    bankName: textOrNull(dto.bankName),
    bankAccountNumber: textOrNull(dto.bankAccountNumber),
    bankAccountHolder: textOrNull(dto.bankAccountHolder),
  };
}

function toResponse(supplier: Supplier, actor: AuthUser): SupplierResponseDto {
  const isVisible = canSeePrices(actor);
  return {
    id: supplier.id,
    name: supplier.name,
    categories: supplier.categories,
    contactName: supplier.contactName,
    phone: supplier.phone,
    address: supplier.address,
    notes: supplier.notes,
    paymentTermDays: supplier.paymentTermDays,
    taxNumber: isVisible ? supplier.taxNumber : null,
    bankName: isVisible ? supplier.bankName : null,
    bankAccountNumber: isVisible ? supplier.bankAccountNumber : null,
    bankAccountHolder: isVisible ? supplier.bankAccountHolder : null,
    isActive: supplier.isActive,
  };
}

@Injectable()
export class SuppliersService {
  private readonly prisma: PrismaService;
  private readonly auditLogs: AuditLogsService;

  constructor(prisma: PrismaService, auditLogs: AuditLogsService) {
    this.prisma = prisma;
    this.auditLogs = auditLogs;
  }

  async list(actor: AuthUser): Promise<SupplierResponseDto[]> {
    const suppliers = await this.prisma.supplier.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
    });
    return suppliers.map((supplier) => toResponse(supplier, actor));
  }

  async getOrThrow(id: string): Promise<Supplier> {
    const supplier = await this.prisma.supplier.findFirst({
      where: { id, deletedAt: null },
    });
    if (!supplier) {
      throw new NotFoundException('Supplier tidak ditemukan');
    }
    return supplier;
  }

  async create(
    dto: CreateSupplierDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<SupplierResponseDto> {
    this.assertMaySetPayment(dto, actor);
    await this.assertNameFree(dto.name);
    this.assertBankAccount(dto);
    const supplier = await this.prisma.supplier.create({
      data: { ...toData(dto), name: dto.name },
    });
    await this.auditLogs.record({
      action: 'supplier.create',
      actor,
      targetType: 'supplier',
      targetId: supplier.id,
      ipAddress: ip,
    });
    return toResponse(supplier, actor);
  }

  async update(
    id: string,
    dto: UpdateSupplierDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<SupplierResponseDto> {
    this.assertMaySetPayment(dto, actor);
    const current = await this.getOrThrow(id);
    if (dto.name !== undefined) {
      await this.assertNameFree(dto.name, id);
    }
    this.assertBankAccount(dto, current);
    const supplier = await this.prisma.supplier.update({
      where: { id },
      data: { ...toData(dto), isActive: dto.isActive },
    });
    await this.auditLogs.record({
      action: 'supplier.update',
      actor,
      targetType: 'supplier',
      targetId: id,
      metadata: { changed: this.changedFields(current, supplier) },
      ipAddress: ip,
    });
    return toResponse(supplier, actor);
  }

  /** Names of the changed fields, so a changed bank account can be traced */
  private changedFields(before: Supplier, after: Supplier): string[] {
    const keys = Object.keys(before) as Array<keyof Supplier>;
    return keys.filter(
      (key) =>
        key !== 'updatedAt' &&
        JSON.stringify(before[key]) !== JSON.stringify(after[key]),
    );
  }

  private assertMaySetPayment(dto: UpdateSupplierDto, actor: AuthUser): void {
    const isTouched = PAYMENT_FIELDS.some((field) => dto[field] !== undefined);
    if (isTouched && !canWritePrices(actor)) {
      throw new ForbiddenException(
        'Termin bayar, NPWP, dan rekening hanya bisa diisi Finance atau Admin Sistem',
      );
    }
  }

  private async assertNameFree(name: string, exceptId?: string): Promise<void> {
    const same = await findSupplierByName(this.prisma, name, exceptId);
    if (same) {
      throw new ConflictException(
        `Supplier ini sudah terdaftar dengan nama ${same.name}`,
      );
    }
  }

  private assertBankAccount(dto: UpdateSupplierDto, current?: Supplier): void {
    const merged = Object.fromEntries(
      BANK_FIELDS.map((field) => {
        const next = textOrNull(dto[field]);
        return [field, next === undefined ? (current?.[field] ?? null) : next];
      }),
    ) as unknown as BankAccount;
    if (!isBankAccountComplete(merged)) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'bankAccountNumber',
            message:
              'Isi nama bank, nomor rekening, dan atas nama, atau kosongkan semuanya',
          },
        ],
      });
    }
  }
}
