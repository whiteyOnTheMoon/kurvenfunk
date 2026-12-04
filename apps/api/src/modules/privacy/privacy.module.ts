import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AuthModule } from '../auth/auth.module';
import { KeycloakSessionRevoker } from '../moderation/keycloak-session-revoker';
import { UsersModule } from '../users/users.module';
import { AccountDeletionService } from './account-deletion.service';
import { DataExportService } from './data-export.service';
import { PrivacyController } from './privacy.controller';

@Module({
  imports: [AuthModule, UsersModule],
  controllers: [PrivacyController],
  providers: [
    {
      provide: DataExportService,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => new DataExportService(config),
    },
    KeycloakSessionRevoker,
    {
      provide: AccountDeletionService,
      inject: [KeycloakSessionRevoker],
      useFactory: (keycloak: KeycloakSessionRevoker) => new AccountDeletionService(keycloak),
    },
  ],
})
export class PrivacyModule {}
