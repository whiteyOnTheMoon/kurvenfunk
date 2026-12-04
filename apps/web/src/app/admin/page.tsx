import { AdminDashboard } from '../../features/admin/system-pages/admin-dashboard';
import { env } from '../../lib/env';

export default function AdminPage() {
  return <AdminDashboard apiUrl={env.API_URL} />;
}
