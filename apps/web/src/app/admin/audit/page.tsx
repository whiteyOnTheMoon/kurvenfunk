import { AdminAuditLog } from '../../../features/admin/system-pages/admin-audit-log';
import { env } from '../../../lib/env';

export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { targetUserId } = await searchParams;
  return (
    <AdminAuditLog
      apiUrl={env.API_URL}
      initialTargetUserId={typeof targetUserId === 'string' ? targetUserId : undefined}
    />
  );
}
