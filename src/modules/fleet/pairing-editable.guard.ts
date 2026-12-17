import {
  type CanActivate,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { AtmsClient } from '../atms/client/atms.client.js';

/** Once ATMS is connected it owns truck–chassis pairs; a change here would be undone within the hour. */
@Injectable()
export class PairingEditableGuard implements CanActivate {
  private readonly atms: AtmsClient;

  constructor(atms: AtmsClient) {
    this.atms = atms;
  }

  canActivate(): boolean {
    if (this.atms.isEnabled) {
      throw new ConflictException(
        'Rangkaian truk dan sasis mengikuti ATMS. Ubah di ATMS.',
      );
    }
    return true;
  }
}
