import type { NextConfig } from 'next';

import { env } from './src/lib/env';
import { buildSecurityHeaders } from './src/lib/security-headers';

const nextConfig: NextConfig = {
  output: 'standalone',
  async headers() {
    return [
      {
        source: '/:path*',
        headers: buildSecurityHeaders({
          webUrl: env.WEB_URL,
          apiUrl: env.API_URL,
          authUrl: env.AUTH_URL,
          development: env.NODE_ENV === 'development',
        }),
      },
    ];
  },
};

export default nextConfig;
