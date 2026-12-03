import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { CommentModerationController, CommentsController } from './comments.controller';
import { CommentSpamProtectionService } from './comment-spam-protection.service';
import { CommentsService } from './comments.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [AuthModule, UsersModule, NotificationsModule],
  controllers: [CommentsController, CommentModerationController],
  providers: [CommentsService, CommentSpamProtectionService],
})
export class CommentsModule {}
