import { Body, Controller, Get, Header, Put, Req, UseGuards } from '@nestjs/common';
import { NOTIFICATION_TYPES } from '@kurvenfunk/types';
import { z } from 'zod';

import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import {
  NOTIFICATION_CHANNELS,
  NotificationPreferencesService,
} from './notification-preferences.service';

export const updatePreferencesSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            type: z.enum(NOTIFICATION_TYPES),
            channel: z.enum(NOTIFICATION_CHANNELS),
          })
          .strict(),
      )
      .min(1)
      .max(NOTIFICATION_TYPES.length)
      .refine((items) => new Set(items.map((item) => item.type)).size === items.length, {
        message: 'Each notification type may appear only once.',
      }),
  })
  .strict();

type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;

/** Own preferences only: the recipient is always the verified JWT subject. */
@Controller('notifications/preferences')
@UseGuards(AuthGuard)
export class NotificationPreferencesController {
  constructor(private readonly preferences: NotificationPreferencesService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Req() request: AuthenticatedRequest) {
    return this.preferences.listForUser(request.user!.kurvenfunkUserId);
  }

  @Put()
  @Header('Cache-Control', 'private, no-store')
  update(
    @Req() request: AuthenticatedRequest,
    @Body(new ZodValidationPipe(updatePreferencesSchema)) input: UpdatePreferencesInput,
  ) {
    return this.preferences.update(request.user!.kurvenfunkUserId, input.items);
  }
}
