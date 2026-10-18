import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function middleware(request: NextRequest) {
  const url = request.nextUrl.clone();
  const hostname = request.headers.get('host') || '';

  // Internal assets, api, next static files pass through untouched
  if (
    url.pathname.startsWith('/_next') ||
    url.pathname.startsWith('/api') ||
    url.pathname.startsWith('/favicon.ico') ||
    url.pathname.includes('.')
  ) {
    return NextResponse.next();
  }

  // Detect sistema subdomain (e.g. sistema.calculadordeimpuestosseniat.com or sistema.localhost)
  // or query parameter ?app=true for local dev convenience
  const isSistema =
    hostname.startsWith('sistema.') ||
    url.searchParams.get('app') === 'true';

  // Apex marketing domain: calculadordeimpuestosseniat.com (or localhost without sistema.)
  if (!isSistema) {
    // If accessing root '/' on apex domain, rewrite internally to /landing
    if (url.pathname === '/') {
      url.pathname = '/landing';
      return NextResponse.rewrite(url);
    }
  } else {
    // On sistema subdomain:
    // If user explicitly accesses /landing, redirect to app home '/'
    if (url.pathname === '/landing') {
      url.pathname = '/';
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};

