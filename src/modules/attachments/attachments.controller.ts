import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ResponseMessage } from '../../common/decorators/response-message.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { OPERATIONAL_ROLES } from '../../common/access/roles.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AttachmentCategory } from '../../generated/prisma/enums.js';
import {
  ATTACHMENT_URL_TTL_SECONDS,
  AttachmentsService,
  type UploadedFile as StoredUpload,
} from './attachments.service.js';
import {
  AttachmentResponseDto,
  ListAttachmentsQueryDto,
  SignedFileQueryDto,
  UploadAttachmentDto,
} from './dto/attachment.dto.js';

/** Everyone who performs an action that needs evidence (all roles except VIEWER). */
const UPLOAD_ROLES = OPERATIONAL_ROLES;

@ApiTags('Attachments')
@ApiBearerAuth()
@Controller('attachments')
export class AttachmentsController {
  private readonly attachments: AttachmentsService;

  constructor(attachments: AttachmentsService) {
    this.attachments = attachments;
  }

  @Post()
  @Roles(...UPLOAD_ROLES)
  @UseInterceptors(FileInterceptor('file'))
  @ResponseMessage('File berhasil diunggah')
  @ApiOperation({
    summary:
      'Unggah 1 file (staged). Pakai id-nya di aksi terkait (attachmentIds); tidak dipakai dalam 24 jam → dihapus',
    description:
      'Foto: JPG/PNG. BAP_DOCUMENT, DELIVERY_ORDER_DOCUMENT, SUPPLIER_INVOICE_DOCUMENT, PAYMENT_PROOF, TIRE_SALE_PROOF: JPG/PNG/PDF. Tipe dicek dari isi file. Maks. MAX_UPLOAD_MB (default 25 MB) → 413.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'category'],
      properties: {
        file: { type: 'string', format: 'binary' },
        category: { type: 'string', enum: Object.values(AttachmentCategory) },
      },
    },
  })
  @ApiCreatedResponse({ type: AttachmentResponseDto })
  upload(
    @UploadedFile() file: StoredUpload | undefined,
    @Body() dto: UploadAttachmentDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<AttachmentResponseDto> {
    return this.attachments.upload(file, dto.category, actor, req.ip ?? null);
  }

  @Get()
  @ResponseMessage('Data lampiran berhasil diambil')
  @ApiOperation({
    summary:
      'Lampiran milik satu data (mis. entityType=VEHICLE_INSPECTION&entityId=…)',
  })
  @ApiOkResponse({ type: [AttachmentResponseDto] })
  list(
    @Query() query: ListAttachmentsQueryDto,
  ): Promise<AttachmentResponseDto[]> {
    return this.attachments.list(query.entityType, query.entityId);
  }

  @Get(':id')
  @ResponseMessage('Data lampiran berhasil diambil')
  @ApiOperation({
    summary:
      'Metadata + URL bertanda tangan yang baru (untuk memperbarui URL kedaluwarsa)',
  })
  @ApiOkResponse({ type: AttachmentResponseDto })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ): Promise<AttachmentResponseDto> {
    return this.attachments.findOne(id, actor);
  }

  @Get(':id/file')
  @Public()
  @ApiOperation({
    summary:
      'Isi file lewat URL bertanda tangan (tanpa Authorization; bisa dipakai langsung di <img src>)',
  })
  @ApiProduces('image/jpeg', 'image/png', 'application/pdf')
  async file(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: SignedFileQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.attachments.openSigned(
      id,
      query.expires,
      query.signature,
    );
    // the FE runs on another origin: allow <img> embedding (helmet defaults to same-origin)
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader(
      'Cache-Control',
      `private, max-age=${ATTACHMENT_URL_TTL_SECONDS}`,
    );
    return new StreamableFile(file.stream, {
      type: file.mimeType,
      length: file.sizeBytes,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
    });
  }

  @Delete(':id')
  @Roles(...UPLOAD_ROLES)
  @ResponseMessage('Unggahan dibatalkan')
  @ApiOperation({
    summary:
      'Batalkan unggahan yang belum dipakai (lampiran yang sudah jadi bukti tidak bisa dihapus)',
  })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<null> {
    await this.attachments.removeStaged(id, actor, req.ip ?? null);
    return null;
  }
}
