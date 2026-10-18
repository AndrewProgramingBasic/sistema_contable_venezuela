/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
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
