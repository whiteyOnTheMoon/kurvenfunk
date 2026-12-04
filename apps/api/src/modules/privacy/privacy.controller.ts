import { Controller, Get, Header, Req, UseGuards } from '@nestjs/common';

import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { DataExportService } from './data-export.service';

@Controller('privacy')
export class PrivacyController {
  constructor(private readonly exports: DataExportService) {}

  @Get('me/export')
  @UseGuards(AuthGuard)
  @Header('Cache-Control', 'no-store')
  @Header('Content-Disposition', 'attachment; filename="kurvenfunk-datenexport.json"')
  exportOwnData(@Req() request: AuthenticatedRequest) {
    const user = request.user!;
    const email = typeof user.email === 'string' ? user.email : null;
    return this.exports.exportFor(user.kurvenfunkUserId, email);
  }
}
