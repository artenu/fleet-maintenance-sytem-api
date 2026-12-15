import { randomUUID } from 'node:crypto';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation.js';

/**
 * Local-disk storage under UPLOAD_DIR (Artenu v2.3 §12.3). Stored names are generated
 * here (`YYYY/MM/<uuid>.<ext>`), never taken from the client. Swap this class for an
 * S3/MinIO implementation without touching callers.
 */
@Injectable()
export class FileStorageService {
  private readonly root: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.root = resolve(config.get('UPLOAD_DIR', { infer: true }));
  }

  async save(
    content: Buffer,
    extension: string,
    now = new Date(),
  ): Promise<string> {
    const folder = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const storedName = `${folder}/${randomUUID()}${extension}`;
    await mkdir(join(this.root, folder), { recursive: true });
    await writeFile(this.pathOf(storedName), content, { flag: 'wx' });
    return storedName;
  }

  async open(storedName: string): Promise<ReadStream> {
    const path = this.pathOf(storedName);
    try {
      await stat(path);
    } catch {
      throw new NotFoundException('File tidak ditemukan');
    }
    return createReadStream(path);
  }

  async remove(storedName: string): Promise<void> {
    try {
      await unlink(this.pathOf(storedName));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }

  /** Resolves inside UPLOAD_DIR only (defence in depth against path traversal). */
  private pathOf(storedName: string): string {
    const path = resolve(this.root, storedName);
    const rel = relative(this.root, path);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      throw new NotFoundException('File tidak ditemukan');
    }
    return path;
  }
}
