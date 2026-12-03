import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';

import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { NotificationInboxService } from './notification-inbox.service';

export const markAllReadSchema = z
  .object({
    // The moment the client rendered its list; newer notifications stay unread.
    before: z.iso.datetime({ offset: true }).optional(),
  })
  .strict();

type MarkAllReadInput = z.infer<typeof markAllReadSchema>;

/**
 * The authenticated subject is the ONLY recipient identity accepted here.
 * BANNED accounts are rejected by AuthGuard; LIMITED accounts may still read
 * and acknowledge their own (moderation) notifications.
 */
@Controller('notifications')
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(private readonly inbox: NotificationInboxService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @Req() request: AuthenticatedRequest,
    @Query('cursor') cursor?: unknown,
    @Query('limit') limit?: unknown,
    @Query('filter') filter?: unknown,
  ) {
    return this.inbox.listForUser(request.user!.kurvenfunkUserId, { cursor, limit, filter });
  }

  @Get('unread-count')
  @Header('Cache-Control', 'private, no-store')
  unreadCount(@Req() request: AuthenticatedRequest) {
    return this.inbox.countUnreadForUser(request.user!.kurvenfunkUserId);
  }

  @Post('read-all')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  markAllRead(
    @Req() request: AuthenticatedRequest,
    @Body(new ZodValidationPipe(markAllReadSchema)) input: MarkAllReadInput,
  ) {
    return this.inbox.markAllRead(
      request.user!.kurvenfunkUserId,
      input.before ? new Date(input.before) : undefined,
    );
  }

  @Put(':id/read')
  @Header('Cache-Control', 'private, no-store')
  markRead(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.inbox.setReadState(request.user!.kurvenfunkUserId, id, true);
  }

  @Delete(':id/read')
  @Header('Cache-Control', 'private, no-store')
  markUnread(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.inbox.setReadState(request.user!.kurvenfunkUserId, id, false);
  }
}
