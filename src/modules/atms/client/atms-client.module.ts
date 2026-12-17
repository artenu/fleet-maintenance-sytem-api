import { Module } from '@nestjs/common';
import { AtmsClient } from './atms.client.js';

/** Separate from AtmsModule so FleetModule can ask "is ATMS connected?" without a cycle. */
@Module({ providers: [AtmsClient], exports: [AtmsClient] })
export class AtmsClientModule {}
