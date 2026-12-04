import { QUEUE_NAMES } from '@kurvenfunk/types';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

import { AdminAuditService } from './admin-audit.service';
import { AdminDashboardService } from './admin-dashboard.service';
import { AdminUsersService } from './admin-users.service';
import { AdminController } from './admin.controller';
import { KeycloakDirectory } from './keycloak-directory';
import { SystemStatusService } from './system-status.service';

/** Phase 25 (237–245): dashboard, users, audit viewer and system status. */
@Module({
  imports: [
    AuthModule,
    UsersModule,
    // Read-only job counts for the system status (245).
    BullModule.registerQueue(
      { name: QUEUE_NAMES.SEARCH_INDEX },
      { name: QUEUE_NAMES.NOTIFICATIONS },
      { name: QUEUE_NAMES.NEWS_IMPORT },
    ),
  ],
  controllers: [AdminController],
  providers: [
    AdminDashboardService,
    AdminUsersService,
    AdminAuditService,
    SystemStatusService,
    {
      provide: KeycloakDirectory,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => new KeycloakDirectory(config),
    },
  ],
})
export class AdminModule {}
