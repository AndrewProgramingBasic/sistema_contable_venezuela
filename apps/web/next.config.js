/** @type {import('next').NextConfig} */

// Defensive HTTP headers applied to every route (pages, assets and the /api proxy).
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
];

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  async rewrites() {
    const internalUrl = process.env.API_INTERNAL_URL || 'http://core-api:8080';
    return [
      {
        source: '/api/v1/:path*',
        destination: `${internalUrl}/v1/:path*`,
      },
      {
        source: '/api/:path*',
        destination: `${internalUrl}/v1/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
