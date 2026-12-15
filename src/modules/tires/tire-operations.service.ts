import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma, Tire } from '../../generated/prisma/client.js';
import {
  AttachmentCategory,
  AttachmentEntityType,
  RetreadStatus,
  TireDisposition,
  TireEventType,
  TireLocationType,
  WheelPosition,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseDateOnly } from '../../common/utils/date.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type {
  CompleteRetreadDto,
  DisposeTireDto,
  MarkAfkirDto,
  RequestTireSaleDto,
  MechanicOverrideDto,
  MountTireDto,
  MoveTireDto,
  RecordPunctureDto,
  ReplaceTireDto,
  UnmountDestination,
  UnmountTireDto,
} from './dto/tire-actions.dto.js';
import type { TireActionResultDto } from './dto/tire.dto.js';
import {
  cycleOf,
  nextRetreadStatus,
  normalizePunctures,
  placementViolations,
  placementWarnings,
  retreadBlockReason,
  retreadSendBlockReason,
  TIRE_THRESHOLDS,
  totalPunctures,
} from './rules/tire-rules.js';
import { canWritePrices, TIRE_AFKIR_ROLES } from './tire-access.js';
import { TireEngineService, type ResolvedSlot } from './tire-engine.service.js';
import { TIRE_INCLUDE, type TireRecord } from './tires.mappers.js';
import { TiresService } from './tires.service.js';
import { OPEN_ORDER } from '../purchasing/rules/purchase-rules.js';

type Tx = Prisma.TransactionClient;

const isMounted = (tire: Pick<Tire, 'locationType'>): boolean =>
  tire.locationType === TireLocationType.MOUNTED_HEAD ||
  tire.locationType === TireLocationType.MOUNTED_CHASSIS;

const UNMOUNTED = {
  currentVehicleId: null,
  currentChassisId: null,
  currentPosition: null,
  mountedOdometerKm: null,
};

const NO_OVERRIDE = {
  overrideExtraKm: null,
  overrideReason: null,
  overrideByUserId: null,
  overrideAt: null,
};

/**
 * Every physical change to a tire. Each action runs in one transaction, enforces
 * the SOP rules, writes the append-only lifecycle events, and uses optimistic
 * locking (updatedAt) so two people changing the same tire get a 409 instead of
 * silently overwriting each other.
 */
@Injectable()
export class TireOperationsService {
  private readonly prisma: PrismaService;
  private readonly engine: TireEngineService;
  private readonly tires: TiresService;
  private readonly auditLogs: AuditLogsService;
  private readonly attachments: AttachmentsService;

  constructor(
    prisma: PrismaService,
    engine: TireEngineService,
    tires: TiresService,
    auditLogs: AuditLogsService,
    attachments: AttachmentsService,
  ) {
    this.prisma = prisma;
    this.engine = engine;
    this.tires = tires;
    this.auditLogs = auditLogs;
    this.attachments = attachments;
  }

  // ---------------------------------------------------------------- mount / unmount

  async mount(
    id: string,
    dto: MountTireDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireActionResultDto> {
    this.assertNotFuture(dto.date, 'date', 'Tanggal pemasangan');
    const slot = await this.engine.resolveSlot(dto);
    let warnings: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      const tire = await this.tires.getOrThrow(id, tx);
      warnings = await this.doMount(tx, tire, slot, actor, dto.notes, dto.date);
    });
    return this.finish(id, 'tire.mount', actor, ip, warnings, {
      position: dto.position,
    });
  }

  async unmount(
    id: string,
    dto: UnmountTireDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireActionResultDto> {
    await this.prisma.$transaction(async (tx) => {
      const tire = await this.tires.getOrThrow(id, tx);
      await this.doUnmount(tx, tire, dto.destination, actor, dto.notes);
    });
    return this.finish(id, 'tire.unmount', actor, ip, [], {
      destination: dto.destination,
    });
  }

  /** Old tire off (to warehouse / retread / AFKIR) and a warehouse tire on, atomically. */
  async replace(
    id: string,
    dto: ReplaceTireDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireActionResultDto> {
    if (dto.replacementTireId === id) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'replacementTireId',
            message: 'Ban pengganti tidak boleh ban yang sama',
          },
        ],
      });
    }
    let warnings: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      const oldTire = await this.tires.getOrThrow(id, tx);
      const slot = await this.engine.withTowingHead(
        this.engine.slotOf(oldTire),
      );
      if (!slot) {
        throw new ConflictException(
          `Ban ${oldTire.serialNumber} tidak sedang terpasang`,
        );
      }
      const replacement = await this.tires.getOrThrow(
        dto.replacementTireId,
        tx,
      );
      this.assertMountable(replacement, slot); // check before touching the old tire
      await this.doUnmount(
        tx,
        oldTire,
        dto.sourceDestination,
        actor,
        dto.notes,
      );
      warnings = await this.doMount(tx, replacement, slot, actor, dto.notes);
    });
    return this.finish(
      dto.replacementTireId,
      'tire.replace',
      actor,
      ip,
      warnings,
      {
        replacedTireId: id,
        sourceDestination: dto.sourceDestination,
      },
    );
  }

  // ---------------------------------------------------------------- move / rotate / swap

  /**
   * Moves a mounted tire to another slot. If the target slot holds a tire, the two
   * swap places. Event: SPARE_SWAP (involves S1), ROTATED (same rig) or TRANSFERRED.
   */
  async move(
    id: string,
    dto: MoveTireDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireActionResultDto> {
    const target = await this.engine.withTowingHead(
      await this.engine.resolveSlot(dto),
    );
    if (!target) {
      throw new ConflictException('Slot tujuan tidak valid');
    }
    const warnings: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      const tire = await this.tires.getOrThrow(id, tx);
      const source = await this.engine.withTowingHead(this.engine.slotOf(tire));
      if (!source) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} tidak sedang terpasang. Gunakan aksi pasang (mount).`,
        );
      }
      if (this.sameSlot(source, target)) {
        throw new UnprocessableEntityException({
          message: 'Validasi gagal',
          errors: [
            {
              field: 'position',
              message: 'Posisi tujuan sama dengan posisi sekarang',
            },
          ],
        });
      }
      const occupantRow = await this.engine.occupant(target, tx);
      const other = occupantRow
        ? await this.tires.getOrThrow(occupantRow.id, tx)
        : null;

      this.assertPlacement(tire, target, false);
      if (other) {
        this.assertPlacement(other, source, false);
      }
      warnings.push(
        ...placementWarnings(target.position, this.engine.placementInput(tire)),
      );
      if (other) {
        warnings.push(
          ...placementWarnings(
            source.position,
            this.engine.placementInput(other),
          ),
        );
      }

      const sourceKm = await this.engine.slotKm(source, tx);
      const targetKm = await this.engine.slotKm(target, tx);
      const eventType =
        source.position === WheelPosition.S1 ||
        target.position === WheelPosition.S1
          ? TireEventType.SPARE_SWAP
          : this.rigId(source) === this.rigId(target)
            ? TireEventType.ROTATED
            : TireEventType.TRANSFERRED;

      // Park the occupant first: one tire per slot is enforced by a unique index.
      if (other) {
        await this.guardedUpdate(tx, other, {
          locationType: TireLocationType.WAREHOUSE,
          ...UNMOUNTED,
        });
      }
      await this.guardedUpdate(tx, tire, {
        ...this.engine.slotData(target),
        mountedOdometerKm: targetKm,
        accumulatedKm:
          tire.accumulatedKm +
          Math.max(0, sourceKm - (tire.mountedOdometerKm ?? sourceKm)),
        ...NO_OVERRIDE,
      });
      await this.recordMoveEvent(
        tx,
        actor,
        eventType,
        tire,
        source,
        target,
        sourceKm,
        targetKm,
        dto.notes,
      );

      if (other) {
        const parked = await tx.tire.findUniqueOrThrow({
          where: { id: other.id },
        });
        await this.guardedUpdate(tx, parked, {
          ...this.engine.slotData(source),
          mountedOdometerKm: sourceKm,
          accumulatedKm:
            other.accumulatedKm +
            Math.max(0, targetKm - (other.mountedOdometerKm ?? targetKm)),
          ...NO_OVERRIDE,
        });
        await this.recordMoveEvent(
          tx,
          actor,
          eventType,
          other,
          target,
          source,
          targetKm,
          sourceKm,
          dto.notes,
        );
      }
    });
    return this.finish(id, 'tire.move', actor, ip, warnings, {
      position: dto.position,
    });
  }

  // ---------------------------------------------------------------- retread / AFKIR / disposal

  async completeRetread(
    id: string,
    dto: CompleteRetreadDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireActionResultDto> {
    if (dto.cost !== undefined && !canWritePrices(actor)) {
      throw new ForbiddenException(
        'Hanya Admin/Finance yang boleh mengisi biaya vulkanisir',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const onOrder = await tx.purchaseOrderItemTire.findFirst({
        where: {
          tireId: id,
          returnedAt: null,
          purchaseOrderItem: {
            purchaseOrder: { deletedAt: null, status: { in: OPEN_ORDER } },
          },
        },
        select: {
          purchaseOrderItem: {
            select: { purchaseOrder: { select: { poNumber: true } } },
          },
        },
      });
      if (onOrder) {
        throw new ConflictException(
          `Ban ini ada di ${onOrder.purchaseOrderItem.purchaseOrder.poNumber}: catat kembalinya lewat "Terima barang" PO tersebut`,
        );
      }
      await this.applyRetread(tx, id, actor, {
        cost: dto.cost ?? null,
        notes: dto.notes ?? null,
      });
    });
    return this.finish(id, 'tire.retread_complete', actor, ip, []);
  }

  /**
   * A tire back from the retreader: next R status, into the warehouse, condition
   * to be re-inspected. Used directly and by the retread PO receipt (cost = PO price).
   */
  async applyRetread(
    tx: Tx,
    tireId: string,
    actor: AuthUser,
    options: {
      cost: Prisma.Decimal | string | null;
      notes: string | null;
      date?: string;
      referenceType?: string;
      referenceId?: string;
    },
  ): Promise<void> {
    const tire = await this.tires.getOrThrow(tireId, tx);
    if (tire.locationType !== TireLocationType.RETREAD) {
      throw new ConflictException(
        `Ban ${tire.serialNumber} tidak sedang di vulkanisir`,
      );
    }
    const next = nextRetreadStatus(tire.retreadStatus);
    if (!next) {
      throw new ConflictException(
        `Ban ${tire.serialNumber} sudah ${tire.retreadStatus}: tidak bisa divulkanisir lagi`,
      );
    }
    const data = {
      locationType: TireLocationType.WAREHOUSE,
      retreadStatus: next,
      // new tread: condition must be re-checked by a surveyor
      lastPhysicalPercent: null,
      lastTreadDepthMm: null,
    };
    await this.guardedUpdate(tx, tire, {
      ...data,
      expiryDate: this.engine.expiryDateFor({ ...tire, ...data }),
    });
    await this.engine.recordEvent(tx, actor, {
      tireId: tire.id,
      eventType: TireEventType.RETREADED,
      eventDate: options.date,
      fromLocationType: TireLocationType.RETREAD,
      toLocationType: TireLocationType.WAREHOUSE,
      retreadStatusBefore: tire.retreadStatus,
      retreadStatusAfter: next,
      amount: options.cost,
      referenceType: options.referenceType,
      referenceId: options.referenceId,
      notes: options.notes,
    });
  }

  /** Retread PO receipt: the vendor refused this casing, so it comes back as AFKIR. */
  async rejectRetread(
    tx: Tx,
    tireId: string,
    actor: AuthUser,
    options: {
      notes: string;
      date: string;
      referenceType: string;
      referenceId: string;
    },
  ): Promise<void> {
    const tire = await this.tires.getOrThrow(tireId, tx);
    if (tire.locationType !== TireLocationType.RETREAD) {
      throw new ConflictException(
        `Ban ${tire.serialNumber} tidak sedang di vulkanisir`,
      );
    }
    const { date, ...event } = options;
    await this.writeOff(tx, tire, actor, { ...event, eventDate: date });
  }

  /**
   * Approved retread PO: a used warehouse tire leaves for the vendor. A tire already
   * set aside (unmounted to RETREAD) stays as it is. Returns true when it was moved.
   */
  async sendToRetread(
    tx: Tx,
    tireId: string,
    actor: AuthUser,
    reference: { notes: string; referenceType: string; referenceId: string },
  ): Promise<boolean> {
    const tire = await this.tires.getOrThrow(tireId, tx);
    const blocked = retreadSendBlockReason(tire);
    if (blocked) {
      throw new ConflictException(blocked);
    }
    if (tire.locationType === TireLocationType.RETREAD) {
      return false;
    }
    await this.relocate(tx, tire, TireLocationType.RETREAD);
    await this.engine.recordEvent(tx, actor, {
      tireId: tire.id,
      eventType: TireEventType.SENT_TO_RETREAD,
      fromLocationType: TireLocationType.WAREHOUSE,
      toLocationType: TireLocationType.RETREAD,
      retreadStatusBefore: tire.retreadStatus,
      retreadStatusAfter: tire.retreadStatus,
      ...reference,
    });
    return true;
  }

  /** Cancelled retread PO: the tire goes back to the warehouse with the same R status. */
  async returnUnretreaded(
    tx: Tx,
    tireId: string,
    actor: AuthUser,
    reference: { notes: string; referenceType: string; referenceId: string },
  ): Promise<void> {
    const tire = await this.tires.getOrThrow(tireId, tx);
    if (tire.locationType !== TireLocationType.RETREAD) {
      return; // e.g. marked AFKIR meanwhile: already back in the warehouse
    }
    await this.relocate(tx, tire, TireLocationType.WAREHOUSE);
    await this.engine.recordEvent(tx, actor, {
      tireId: tire.id,
      eventType: TireEventType.RECEIVED_TO_WAREHOUSE,
      fromLocationType: TireLocationType.RETREAD,
      toLocationType: TireLocationType.WAREHOUSE,
      retreadStatusBefore: tire.retreadStatus,
      retreadStatusAfter: tire.retreadStatus,
      ...reference,
    });
  }

  private async relocate(
    tx: Tx,
    tire: TireRecord,
    locationType: TireLocationType,
  ): Promise<void> {
    await this.guardedUpdate(tx, tire, {
      locationType,
      expiryDate: this.engine.expiryDateFor({ ...tire, locationType }),
    });
  }

  /** Gudang / mekanik flags an AFKIR tire in the warehouse for sale; Finance records the sale. */
  async requestSale(
    id: string,
    dto: RequestTireSaleDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireActionResultDto> {
    await this.prisma.$transaction(async (tx) => {
      const tire = await this.tires.getOrThrow(id, tx);
      if (
        tire.retreadStatus !== RetreadStatus.AFKIR ||
        tire.locationType !== TireLocationType.WAREHOUSE
      ) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} harus berstatus AFKIR di gudang sebelum diajukan untuk dijual`,
        );
      }
      if (tire.saleRequestedAt) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} sudah diajukan untuk dijual`,
        );
      }
      await this.guardedUpdate(tx, tire, {
        saleRequestedAt: new Date(),
        saleRequestedByName: actor.name,
        saleRequestNote: dto.note ?? null,
      });
    });
    return this.finish(id, 'tire.sale_request', actor, ip, []);
  }

  async markAfkir(
    id: string,
    dto: MarkAfkirDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireActionResultDto> {
    this.assertNotFuture(dto.date, 'date', 'Tanggal AFKIR');
    await this.prisma.$transaction(async (tx) => {
      const tire = await this.tires.getOrThrow(id, tx);
      if (isMounted(tire)) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} masih terpasang. Lepas dengan tujuan AFKIR (unmount destination=AFKIR).`,
        );
      }
      if (
        tire.locationType === TireLocationType.DISPOSED ||
        tire.retreadStatus === RetreadStatus.AFKIR
      ) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} sudah berstatus AFKIR`,
        );
      }
      await this.writeOff(tx, tire, actor, {
        notes: dto.reason,
        eventDate: dto.date,
      });
    });
    return this.finish(id, 'tire.afkir', actor, ip, []);
  }

  /** Unusable, kept in the warehouse's AFKIR area until it is destroyed or sold. */
  private async writeOff(
    tx: Tx,
    tire: TireRecord,
    actor: AuthUser,
    event: {
      notes: string;
      eventDate?: string;
      referenceType?: string;
      referenceId?: string;
    },
  ): Promise<void> {
    const data = {
      locationType: TireLocationType.WAREHOUSE,
      retreadStatus: RetreadStatus.AFKIR,
    };
    await this.guardedUpdate(tx, tire, {
      ...data,
      expiryDate: this.engine.expiryDateFor({ ...tire, ...data }),
    });
    await this.engine.recordEvent(tx, actor, {
      tireId: tire.id,
      eventType: TireEventType.MARKED_AFKIR,
      fromLocationType: tire.locationType,
      toLocationType: TireLocationType.WAREHOUSE,
      retreadStatusBefore: tire.retreadStatus,
      retreadStatusAfter: RetreadStatus.AFKIR,
      ...event,
    });
  }

  /** MOM 23: final status of an AFKIR tire — destroyed (SCRAPPED) or sold (SOLD). */
  async dispose(
    id: string,
    dto: DisposeTireDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireActionResultDto> {
    this.assertNotFuture(dto.disposedAt, 'disposedAt', 'Tanggal status akhir');
    if (dto.disposition === TireDisposition.SCRAPPED) {
      this.assertMayWriteOff(actor);
    }
    if (dto.disposition === TireDisposition.SOLD) {
      if (!canWritePrices(actor)) {
        throw new ForbiddenException(
          'Penjualan ban hanya dapat dicatat oleh Admin/Finance',
        );
      }
      const errors = [
        ...(dto.salePrice === undefined
          ? [
              {
                field: 'salePrice',
                message: 'Harga jual wajib diisi untuk ban dijual',
              },
            ]
          : []),
        ...(!dto.buyerName
          ? [
              {
                field: 'buyerName',
                message: 'Nama pembeli wajib diisi untuk ban dijual',
              },
            ]
          : []),
      ];
      if (errors.length > 0) {
        throw new UnprocessableEntityException({
          message: 'Validasi gagal',
          errors,
        });
      }
      if (!dto.attachmentIds?.length) {
        throw new UnprocessableEntityException({
          message: 'Validasi gagal',
          errors: [
            {
              field: 'attachmentIds',
              message:
                'Bukti penjualan (kwitansi / bukti transfer) wajib dilampirkan',
            },
          ],
        });
      }
    } else if (
      dto.salePrice !== undefined ||
      dto.buyerName ||
      dto.attachmentIds?.length
    ) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [
          {
            field: 'salePrice',
            message: 'Harga jual, pembeli & bukti hanya untuk ban yang dijual',
          },
        ],
      });
    }

    await this.prisma.$transaction(async (tx) => {
      const tire = await this.tires.getOrThrow(id, tx);
      if (tire.locationType === TireLocationType.DISPOSED) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} sudah memiliki status akhir`,
        );
      }
      if (
        tire.retreadStatus !== RetreadStatus.AFKIR ||
        tire.locationType !== TireLocationType.WAREHOUSE
      ) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} harus berstatus AFKIR di gudang sebelum dimusnahkan/dijual`,
        );
      }
      const disposedAt = dto.disposedAt ?? this.engine.today();
      await this.guardedUpdate(tx, tire, {
        locationType: TireLocationType.DISPOSED,
        finalDisposition: dto.disposition,
        disposedAt: parseDateOnly(disposedAt),
        disposalReason: dto.reason,
        salePrice: dto.salePrice ?? null,
        buyerName: dto.buyerName ?? null,
        expiryDate: null,
      });
      const eventId = await this.engine.recordEvent(tx, actor, {
        tireId: tire.id,
        eventType:
          dto.disposition === TireDisposition.SOLD
            ? TireEventType.DISPOSED_SOLD
            : TireEventType.DISPOSED_SCRAPPED,
        eventDate: disposedAt,
        fromLocationType: TireLocationType.WAREHOUSE,
        toLocationType: TireLocationType.DISPOSED,
        amount: dto.salePrice,
        notes: dto.buyerName
          ? `${dto.reason} — Pembeli: ${dto.buyerName}`
          : dto.reason,
      });
      if (dto.disposition === TireDisposition.SOLD) {
        await this.attachments.claim(tx, {
          ids: dto.attachmentIds ?? [],
          categories: [AttachmentCategory.TIRE_SALE_PROOF],
          entityType: AttachmentEntityType.TIRE_EVENT,
          entityId: eventId,
          actor,
          field: 'attachmentIds',
        });
      }
    });
    return this.finish(id, 'tire.dispose', actor, ip, [], {
      disposition: dto.disposition,
    });
  }

  // ---------------------------------------------------------------- override & punctures

  /** Golden Rule #4: mechanic grants up to +5.000 KM on the current position (photo evidence required). */
  async override(
    id: string,
    dto: MechanicOverrideDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireActionResultDto> {
    const extraKm = dto.extraKm ?? TIRE_THRESHOLDS.MECHANIC_OVERRIDE_KM;
    await this.prisma.$transaction(async (tx) => {
      const tire = await this.tires.getOrThrow(id, tx);
      const slot = await this.engine.withTowingHead(this.engine.slotOf(tire));
      if (!slot) {
        throw new ConflictException(
          `Toleransi KM hanya untuk ban yang sedang terpasang`,
        );
      }
      await this.guardedUpdate(tx, tire, {
        overrideExtraKm: extraKm,
        overrideReason: dto.reason,
        overrideByUserId: actor.id,
        overrideAt: new Date(),
      });
      const eventId = await this.engine.recordEvent(tx, actor, {
        tireId: tire.id,
        eventType: TireEventType.OVERRIDE_APPROVED,
        fromLocationType: tire.locationType,
        fromPosition: tire.currentPosition,
        toLocationType: tire.locationType,
        toPosition: tire.currentPosition,
        ...this.engine.snapshotOf(slot),
        notes: `+${extraKm.toLocaleString('id-ID')} KM — ${dto.reason}`,
      });
      await this.attachments.claim(tx, {
        ids: dto.attachmentIds,
        categories: [AttachmentCategory.TIRE_OVERRIDE_PHOTO],
        entityType: AttachmentEntityType.TIRE_EVENT,
        entityId: eventId,
        actor,
      });
    });
    return this.finish(id, 'tire.mechanic_override', actor, ip, [], {
      extraKm,
    });
  }

  async recordPuncture(
    id: string,
    dto: RecordPunctureDto,
    actor: AuthUser,
    ip: string | null,
  ): Promise<TireActionResultDto> {
    this.assertNotFuture(dto.date, 'date', 'Tanggal bocor/tambal');
    const warnings: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      const tire = await this.tires.getOrThrow(id, tx);
      if (tire.locationType === TireLocationType.DISPOSED) {
        throw new ConflictException(
          `Ban ${tire.serialNumber} sudah tidak aktif`,
        );
      }
      const cycle = dto.retreadCycle ?? cycleOf(tire.retreadStatus);
      const punctures = normalizePunctures(tire.punctureByCycle);
      punctures[cycle] = (punctures[cycle] ?? 0) + (dto.count ?? 1);
      const total = totalPunctures(punctures);
      await this.guardedUpdate(tx, tire, {
        punctureByCycle: punctures,
        totalPunctures: total,
      });
      const slot = await this.engine.withTowingHead(this.engine.slotOf(tire));
      await this.engine.recordEvent(tx, actor, {
        tireId: tire.id,
        eventType: TireEventType.PUNCTURE_REPAIRED,
        eventDate: dto.date,
        fromLocationType: tire.locationType,
        fromPosition: tire.currentPosition,
        ...this.engine.snapshotOf(slot),
        retreadCycle: cycle,
        notes: dto.notes ?? null,
      });
      if (total >= TIRE_THRESHOLDS.MAX_PUNCTURES) {
        warnings.push(
          `WAJIB AFKIR: Ban ${tire.serialNumber} sudah ${total}x bocor/tambal. Ban tidak boleh di-retread dan harus segera diafkirkan.`,
        );
      } else if (total === TIRE_THRESHOLDS.MAX_PUNCTURES - 1) {
        warnings.push(
          `PERINGATAN: Ban ${tire.serialNumber} sudah ${total}x bocor/tambal. Satu kali lagi ban wajib diafkirkan.`,
        );
      }
    });
    return this.finish(id, 'tire.puncture', actor, ip, warnings);
  }

  // ---------------------------------------------------------------- internals

  /** Business dates may be back-dated (historical entry) but never in the future. */
  private assertNotFuture(
    date: string | undefined,
    field: string,
    label: string,
  ): void {
    if (date && date > this.engine.today()) {
      throw new UnprocessableEntityException({
        message: 'Validasi gagal',
        errors: [{ field, message: `${label} tidak boleh di masa depan` }],
      });
    }
  }

  private async doMount(
    tx: Tx,
    tire: TireRecord,
    slot: ResolvedSlot,
    actor: AuthUser,
    notes?: string,
    date?: string,
  ): Promise<string[]> {
    this.assertMountable(tire, slot);
    const occupant = await this.engine.occupant(slot, tx);
    if (occupant) {
      throw new ConflictException(
        `Posisi ${slot.position} sudah terisi ban ${occupant.serialNumber}. Gunakan aksi pindah/ganti.`,
      );
    }
    const km = await this.engine.slotKm(slot, tx);
    const installedOn = date ?? this.engine.today();
    const data = {
      ...this.engine.slotData(slot),
      mountedOdometerKm: km,
      firstInstalledAt: tire.firstInstalledAt ?? parseDateOnly(installedOn),
      ...NO_OVERRIDE,
    };
    await this.guardedUpdate(tx, tire, {
      ...data,
      expiryDate: this.engine.expiryDateFor({ ...tire, ...data }),
    });
    await this.engine.recordEvent(tx, actor, {
      tireId: tire.id,
      eventType: TireEventType.INSTALLED,
      eventDate: installedOn,
      fromLocationType: TireLocationType.WAREHOUSE,
      toLocationType: data.locationType,
      toVehicleId: data.currentVehicleId,
      toChassisId: data.currentChassisId,
      toPosition: slot.position,
      ...this.engine.snapshotOf(slot),
      odometerKm: km,
      physicalPercent: tire.lastPhysicalPercent,
      retreadStatusAfter: tire.retreadStatus,
      notes: notes ?? null,
    });
    return placementWarnings(
      slot.position,
      this.engine.placementInput(tire, true),
    );
  }

  private async doUnmount(
    tx: Tx,
    tire: TireRecord,
    destination: UnmountDestination,
    actor: AuthUser,
    notes?: string,
  ): Promise<void> {
    const slot = await this.engine.withTowingHead(this.engine.slotOf(tire));
    if (!slot) {
      throw new ConflictException(
        `Ban ${tire.serialNumber} tidak sedang terpasang`,
      );
    }
    if (destination === 'AFKIR') {
      this.assertMayWriteOff(actor);
    }
    if (destination === 'RETREAD') {
      const blocked = retreadBlockReason({
        serialNumber: tire.serialNumber,
        retreadStatus: tire.retreadStatus,
        punctures: normalizePunctures(tire.punctureByCycle),
      });
      if (blocked) {
        throw new ConflictException(blocked);
      }
    }
    const kmNow = await this.engine.slotKm(slot, tx);
    const kmDelta = Math.max(0, kmNow - (tire.mountedOdometerKm ?? kmNow));
    const locationType =
      destination === 'RETREAD'
        ? TireLocationType.RETREAD
        : TireLocationType.WAREHOUSE;
    const retreadStatus =
      destination === 'AFKIR' ? RetreadStatus.AFKIR : tire.retreadStatus;
    const data = {
      locationType,
      retreadStatus,
      ...UNMOUNTED,
      accumulatedKm: tire.accumulatedKm + kmDelta,
      ...NO_OVERRIDE,
    };
    await this.guardedUpdate(tx, tire, {
      ...data,
      expiryDate: this.engine.expiryDateFor({ ...tire, ...data }),
    });

    const from = {
      fromLocationType: tire.locationType,
      fromVehicleId: tire.currentVehicleId,
      fromChassisId: tire.currentChassisId,
      fromPosition: tire.currentPosition,
      ...this.engine.snapshotOf(slot),
    };
    await this.engine.recordEvent(tx, actor, {
      tireId: tire.id,
      eventType: TireEventType.REMOVED,
      ...from,
      toLocationType:
        destination === 'RETREAD'
          ? TireLocationType.RETREAD
          : TireLocationType.WAREHOUSE,
      odometerKm: kmNow,
      kmDelta,
      physicalPercent: tire.lastPhysicalPercent,
      notes: notes ?? null,
    });
    if (destination !== 'WAREHOUSE') {
      await this.engine.recordEvent(tx, actor, {
        tireId: tire.id,
        eventType:
          destination === 'RETREAD'
            ? TireEventType.SENT_TO_RETREAD
            : TireEventType.MARKED_AFKIR,
        ...from,
        toLocationType: locationType,
        retreadStatusBefore: tire.retreadStatus,
        retreadStatusAfter: retreadStatus,
        notes: notes ?? null,
      });
    }
  }

  /** Writing a tire off is the decision of a division head. */
  private assertMayWriteOff(actor: AuthUser): void {
    if (!TIRE_AFKIR_ROLES.includes(actor.role)) {
      throw new ForbiddenException(
        'Ban hanya bisa diafkirkan oleh Kepala Mekanik, Kepala Gudang, atau Admin. Lepas ban ke gudang dulu',
      );
    }
  }

  private async recordMoveEvent(
    tx: Tx,
    actor: AuthUser,
    eventType: TireEventType,
    tire: TireRecord,
    from: ResolvedSlot,
    to: ResolvedSlot,
    fromKm: number,
    toKm: number,
    notes?: string,
  ): Promise<void> {
    const fromData = this.engine.slotData(from);
    const toData = this.engine.slotData(to);
    await this.engine.recordEvent(tx, actor, {
      tireId: tire.id,
      eventType,
      fromLocationType: fromData.locationType,
      fromVehicleId: fromData.currentVehicleId,
      fromChassisId: fromData.currentChassisId,
      fromPosition: from.position,
      toLocationType: toData.locationType,
      toVehicleId: toData.currentVehicleId,
      toChassisId: toData.currentChassisId,
      toPosition: to.position,
      ...this.engine.snapshotOf(to),
      odometerKm: toKm,
      kmDelta: Math.max(0, fromKm - (tire.mountedOdometerKm ?? fromKm)),
      physicalPercent: tire.lastPhysicalPercent,
      notes: notes ?? null,
    });
  }

  /** A tire may be mounted only from the warehouse and only if no blocking rule applies. */
  private assertMountable(tire: TireRecord, slot: ResolvedSlot): void {
    if (tire.locationType !== TireLocationType.WAREHOUSE) {
      const where =
        tire.locationType === TireLocationType.RETREAD
          ? 'sedang di vulkanisir'
          : tire.locationType === TireLocationType.DISPOSED
            ? 'sudah tidak aktif (dimusnahkan/dijual)'
            : `sudah terpasang di posisi ${tire.currentPosition}`;
      throw new ConflictException(`Ban ${tire.serialNumber} ${where}`);
    }
    this.assertPlacement(tire, slot, true);
  }

  private assertPlacement(
    tire: TireRecord,
    slot: ResolvedSlot,
    asIfMounted: boolean,
  ): void {
    const violations = placementViolations(
      slot.position,
      this.engine.placementInput(tire, asIfMounted),
    );
    if (violations.length > 0) {
      throw new ConflictException(violations.join(' '));
    }
  }

  /** Optimistic lock on updatedAt: a concurrent change makes this a 409, never a silent overwrite. */
  private async guardedUpdate(
    tx: Tx,
    tire: Pick<Tire, 'id' | 'updatedAt' | 'serialNumber'>,
    data: Prisma.TireUncheckedUpdateManyInput,
  ): Promise<void> {
    const result = await tx.tire.updateMany({
      where: { id: tire.id, updatedAt: tire.updatedAt },
      data,
    });
    if (result.count !== 1) {
      throw new ConflictException(
        `Data ban ${tire.serialNumber} baru saja diubah pengguna lain. Muat ulang lalu coba lagi.`,
      );
    }
  }

  private sameSlot(a: ResolvedSlot, b: ResolvedSlot): boolean {
    if (a.position !== b.position || a.kind !== b.kind) {
      return false;
    }
    return a.kind === 'HEAD'
      ? a.vehicle.id === (b as typeof a).vehicle.id
      : a.chassis.id === (b as typeof a).chassis.id;
  }

  /** Same rig = same truck, or a truck and the chassis it is towing. */
  private rigId(slot: ResolvedSlot): string {
    return slot.kind === 'HEAD'
      ? slot.vehicle.id
      : (slot.towingHead?.id ?? slot.chassis.id);
  }

  private async finish(
    id: string,
    action: string,
    actor: AuthUser,
    ip: string | null,
    warnings: string[],
    metadata: Prisma.InputJsonObject = {},
  ): Promise<TireActionResultDto> {
    await this.auditLogs.record({
      action,
      actor,
      targetType: 'tire',
      targetId: id,
      metadata,
      ipAddress: ip,
    });
    const tire = await this.prisma.tire.findUniqueOrThrow({
      where: { id },
      include: TIRE_INCLUDE,
    });
    return { tire: await this.engine.toResponse(tire, actor), warnings };
  }
}
