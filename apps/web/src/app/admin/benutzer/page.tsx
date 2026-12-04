import { AdminUserSearch } from '../../../features/admin/system-pages/admin-user-search';
import { env } from '../../../lib/env';

export default function AdminUsersPage() {
  return <AdminUserSearch apiUrl={env.API_URL} />;
}
