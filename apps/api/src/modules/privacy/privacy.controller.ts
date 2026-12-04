import { Body, Controller, Get, Header, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { AccountDeletionService } from './account-deletion.service';
import { DataExportService } from './data-export.service';

const accountDeletionSchema = z.object({ confirmation: z.string().min(1).max(64) }).strict();
type AccountDeletionInput = z.infer<typeof accountDeletionSchema>;

@Controller('privacy')
export class PrivacyController {
  constructor(
    private readonly exports: DataExportService,
    private readonly deletion: AccountDeletionService,
  ) {}

  @Get('me/export')
  @UseGuards(AuthGuard)
  @Header('Cache-Control', 'no-store')
  @Header('Content-Disposition', 'attachment; filename="kurvenfunk-datenexport.json"')
  exportOwnData(@Req() request: AuthenticatedRequest) {
    const user = request.user!;
    const email = typeof user.email === 'string' ? user.email : null;
    return this.exports.exportFor(user.kurvenfunkUserId, email);
  }

  /** Phase 26.251: permanent self-service deletion, confirmed with the nickname. */
  @Post('me/deletion')
  @UseGuards(AuthGuard)
  @Header('Cache-Control', 'no-store')
  deleteOwnAccount(
    @Req() request: AuthenticatedRequest & { requestId?: string },
    @Body(new ZodValidationPipe(accountDeletionSchema)) input: AccountDeletionInput,
  ) {
    const user = request.user!;
    return this.deletion.deleteOwnAccount(
      user.kurvenfunkUserId,
      user.sub,
      input.confirmation,
      request.requestId,
    );
  }
}
