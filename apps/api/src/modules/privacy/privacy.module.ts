import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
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
  ],
})
export class PrivacyModule {}
