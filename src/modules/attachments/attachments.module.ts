import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { AttachmentsController } from './attachments.controller.js';
import { AttachmentsService } from './attachments.service.js';
import { FileStorageService } from './file-storage.service.js';

/** File uploads (Artenu v2.3 §12.3): whitelist by content, UUID names in UPLOAD_DIR, signed URLs. */
@Module({
  imports: [
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => ({
        // kept in memory so the content can be checked before anything touches the disk
        storage: memoryStorage(),
        limits: {
          fileSize: config.get('MAX_UPLOAD_MB', { infer: true }) * 1024 * 1024,
          files: 1,
          fields: 5,
          parts: 6,
        },
      }),
    }),
  ],
  controllers: [AttachmentsController],
  providers: [AttachmentsService, FileStorageService],
  exports: [AttachmentsService],
})
export class AttachmentsModule {}
