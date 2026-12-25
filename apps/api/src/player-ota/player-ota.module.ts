import { Module } from '@nestjs/common';
import { PlayerOtaController } from './player-ota.controller';
import { CanaryAutoPromote } from './canary-auto-promote';
import { UpdateListAlarmService } from './update-list-alarm.service';
import { EmailModule } from '../email/email.module';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  // PrismaModule needed so the controller can persist the APK
  // version that each device self-reports on its /update-check poll.
  // EmailModule: the owner's mail when the release list cannot be read.
  imports: [PrismaModule, EmailModule],
  controllers: [PlayerOtaController],
  // CanaryAutoPromote runs as a background service (process-internal
  // 5-min timer) — it auto-promotes tenants out of canary state once
  // the soak window elapses without install errors.
  // UpdateListAlarmService tells the owner when the release list has been
  // unreadable for hours (nothing is offered to any screen meanwhile).
  providers: [CanaryAutoPromote, UpdateListAlarmService],
})
export class PlayerOtaModule {}
