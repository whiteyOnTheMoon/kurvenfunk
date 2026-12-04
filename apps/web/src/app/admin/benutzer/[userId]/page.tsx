import { AdminUserDetail } from '../../../../features/admin/system-pages/admin-user-detail';
import { env } from '../../../../lib/env';

export default async function AdminUserDetailPage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const { userId } = await params;
  return <AdminUserDetail apiUrl={env.API_URL} userId={userId} />;
}
