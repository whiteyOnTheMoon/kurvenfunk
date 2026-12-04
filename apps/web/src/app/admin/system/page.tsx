import { AdminSystemStatus } from '../../../features/admin/system-pages/admin-system-status';
import { env } from '../../../lib/env';

export default function AdminSystemPage() {
  return <AdminSystemStatus apiUrl={env.API_URL} />;
}
