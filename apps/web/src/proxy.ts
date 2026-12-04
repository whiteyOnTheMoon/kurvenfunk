import { NextResponse, type NextRequest } from 'next/server';

import { indexingEnabled, robotsHeaderFor } from './lib/seo';

/** 284/285: keeps private pages and non-production environments out of search indexes. */
export function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const header = robotsHeaderFor(request.nextUrl.pathname, indexingEnabled());
  if (header) response.headers.set('X-Robots-Tag', header);
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|health).*)'],
};
