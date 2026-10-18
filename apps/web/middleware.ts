import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Mirrors next.config.js headers so rewrites/redirects issued here are covered too.
function withSecurityHeaders(res: NextResponse): NextResponse {
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.headers.set(
    'Permissions-Policy',
    'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()'
  );
  return res;
}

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
    return withSecurityHeaders(NextResponse.next());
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
      return withSecurityHeaders(NextResponse.rewrite(url));
    }
  } else {
    // On sistema subdomain:
    // If user explicitly accesses /landing, redirect to app home '/'
    if (url.pathname === '/landing') {
      url.pathname = '/';
      return withSecurityHeaders(NextResponse.redirect(url));
    }
  }

  return withSecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
