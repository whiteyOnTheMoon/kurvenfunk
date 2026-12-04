import { Controller, Get, Header, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';

import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { PERMISSIONS, ROLE_PERMISSIONS } from '../permissions/permissions.constants';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { AdminAuditService, auditQuerySchema, type AuditQuery } from './admin-audit.service';
import { AdminDashboardService } from './admin-dashboard.service';
import { AdminUsersService } from './admin-users.service';
import { SystemStatusService } from './system-status.service';

/** Phase 25 admin system. Private staff views; never cached by proxies. */
@Controller('admin')
export class AdminController {
  constructor(
    private readonly dashboard: AdminDashboardService,
    private readonly users: AdminUsersService,
    private readonly audit: AdminAuditService,
    private readonly system: SystemStatusService,
  ) {}

  @Get('dashboard')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(PERMISSIONS.ADMIN_DASHBOARD_VIEW)
  getDashboard() {
    return this.dashboard.overview();
  }

  @Get('users')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(PERMISSIONS.USER_ADMIN_READ)
  searchUsers(@Query('q') query?: unknown) {
    return this.users.search(query);
  }

  @Get('users/:userId')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(PERMISSIONS.USER_ADMIN_READ)
  getUser(@Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.users.detail(userId);
  }

  @Get('audit')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(PERMISSIONS.AUDIT_READ)
  listAudit(
    @Req() request: AuthenticatedRequest,
    @Query(new ZodValidationPipe(auditQuerySchema)) query: AuditQuery,
  ) {
    const roles = request.user?.kurvenfunkRoles ?? [];
    return this.audit.list(query, {
      includeIpProtection: roles.some((role) =>
        ROLE_PERMISSIONS[role]?.includes(PERMISSIONS.USER_IPBAN),
      ),
    });
  }

  @Get('system/status')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(PERMISSIONS.SYSTEM_STATUS_READ)
  getSystemStatus() {
    return this.system.status();
  }
}
