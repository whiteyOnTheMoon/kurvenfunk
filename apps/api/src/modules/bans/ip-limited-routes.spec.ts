import { RequestMethod, type Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

import { CommentModerationController, CommentsController } from '../comments/comments.controller';
import { ForumThreadsController } from '../forums/forum-threads.controller';
import { ForumsController } from '../forums/forums.controller';
import { ReactionsController } from '../reactions/reactions.controller';
import {
  ForumPostModerationController,
  ForumPostReportsController,
  ForumPostReportsModerationController,
} from '../reports/forum-post-reports.controller';
import {
  CommentReportsModerationController,
  ReportsController,
} from '../reports/reports.controller';
import { IP_LIMIT_CATEGORY_METADATA_KEY, type IpLimitCategory } from './ip-limited.decorator';

// Route metadata only: keep ESM-only auth dependencies (jose) out of Jest.
jest.mock('../auth/auth.guard', () => ({ AuthGuard: jest.fn() }));
jest.mock('../auth/keycloak-jwt.service', () => ({ KeycloakJwtService: jest.fn() }));

// Prevent the ESM Prisma package from loading in CommonJS Jest unit suites.
jest.mock('@kurvenfunk/database', () => ({
  createPrismaClient: jest.fn(() => ({
    $disconnect: jest.fn().mockResolvedValue(undefined),
  })),
}));

const WRITE_METHODS = new Set([
  RequestMethod.POST,
  RequestMethod.PUT,
  RequestMethod.PATCH,
  RequestMethod.DELETE,
]);

/** Effective IP-limit category of every write route on the given controllers. */
function writeRoutes(controllers: Type[]): Record<string, IpLimitCategory | null> {
  const routes: Record<string, IpLimitCategory | null> = {};
  for (const controller of controllers) {
    const prefix = String(Reflect.getMetadata(PATH_METADATA, controller));
    const proto = controller.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const handler = proto[name];
      if (name === 'constructor' || typeof handler !== 'function') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (method === undefined || !WRITE_METHODS.has(method)) continue;
      const path = String(Reflect.getMetadata(PATH_METADATA, handler));
      const route = `${RequestMethod[method]} ${[prefix, path].filter((p) => p && p !== '/').join('/')}`;
      routes[route] =
        (Reflect.getMetadata(IP_LIMIT_CATEGORY_METADATA_KEY, handler) as IpLimitCategory) ??
        (Reflect.getMetadata(IP_LIMIT_CATEGORY_METADATA_KEY, controller) as IpLimitCategory) ??
        null;
    }
  }
  return routes;
}

describe('IP-limited community write routes', () => {
  it('covers every community write route with the intended quota category', () => {
    // A new write route on these controllers fails this test until its
    // category (or the deliberate absence of one) is decided here.
    expect(
      writeRoutes([
        CommentsController,
        ReactionsController,
        ReportsController,
        ForumPostReportsController,
        ForumThreadsController,
        ForumsController,
      ]),
    ).toEqual({
      'DELETE articles/:articleId/comments/:commentId': 'comments',
      'PATCH articles/:articleId/comments/:commentId': 'comments',
      'POST articles/:articleId/comments/:parentId/replies': 'comments',
      'POST articles/:articleId/comments': 'comments',
      'PUT comments/:commentId/votes': 'comments',
      'DELETE comments/:commentId/votes': 'comments',
      'POST comments/:commentId/reports': 'reports',
      // Forum post reports share the stricter reports quota (was: forum).
      'POST forums/by-slug/:forumSlug/threads/:threadSlug/posts/:postId/reports': 'reports',
      'PUT forums/by-slug/:forumSlug/threads/:threadSlug/subscription': 'forum',
      'DELETE forums/by-slug/:forumSlug/threads/:threadSlug/subscription': 'forum',
      'PUT forums/by-slug/:forumSlug/threads/:threadSlug/unread': 'forum',
      'PUT forums/by-slug/:forumSlug/threads/:threadSlug/read-position': 'forum',
      'PUT forums/by-slug/:forumSlug/threads/:threadSlug/pin': 'forum',
      'DELETE forums/by-slug/:forumSlug/threads/:threadSlug/pin': 'forum',
      'PUT forums/by-slug/:forumSlug/threads/:threadSlug/lock': 'forum',
      'DELETE forums/by-slug/:forumSlug/threads/:threadSlug/lock': 'forum',
      'PUT forums/by-slug/:forumSlug/threads/:threadSlug/move': 'forum',
      'PUT forums/by-slug/:forumSlug/threads/:threadSlug/merge': 'forum',
      'POST forums/by-slug/:forumSlug/threads/:threadSlug/posts': 'forum',
      'POST forums/by-slug/:forumSlug/threads': 'forum',
      'POST forums/clubs/:clubId/ensure': 'forum',
      'POST forums/categories': 'forum',
      'PATCH forums/categories/:id': 'forum',
    });
  });

  it('keeps staff moderation routes outside community IP quotas', () => {
    expect(
      writeRoutes([
        CommentModerationController,
        CommentReportsModerationController,
        ForumPostReportsModerationController,
        ForumPostModerationController,
      ]),
    ).toEqual({
      'DELETE moderation/comments/:commentId': null,
      'POST moderation/comment-reports/:id/resolve': null,
      'POST moderation/forum-post-reports/:id/resolve': null,
      'POST moderation/forum-posts/:id/remove': null,
    });
  });
});
