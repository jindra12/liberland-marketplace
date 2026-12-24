import { withPayload } from '@payloadcms/next/withPayload'

import redirects from './redirects.mjs'

const NEXT_PUBLIC_SERVER_URL =
  process.env.NEXT_PUBLIC_SERVER_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.__NEXT_PRIVATE_ORIGIN || `http://localhost:${process.env.PORT || '3001'}`)
const enableStrictMode = process.env.NODE_ENV === 'production'

/** @type {import('next').NextConfig} */
const nextConfig = {
  // scripts/deploy.sh builds into a spare folder while the live one keeps serving.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  experimental: {
    esmExternals: 'loose',
  },
  images: {
    remotePatterns: [
      ...[NEXT_PUBLIC_SERVER_URL /* 'https://example.com' */].map((item) => {
        const url = new URL(item)

        return {
          hostname: url.hostname,
          protocol: url.protocol.replace(':', ''),
        }
      }),
    ],
  },
  webpack: (webpackConfig) => {
    webpackConfig.resolve.extensionAlias = {
      '.cjs': ['.cts', '.cjs'],
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
    }

    return webpackConfig
  },
  reactStrictMode: enableStrictMode,
  redirects,
  // Uploaded files are shown as plain pictures and media, also the ones stored before formats were limited.
  headers: async () =>
    ['/media/:path*', '/api/media/file/:path*'].map((source) => ({
      source,
      headers: [
        {
          key: 'Content-Security-Policy',
          value:
            "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
        },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
      ],
    })),
}

export default withPayload(nextConfig, { devBundleServerPackages: false })
