import { createRequire } from 'module';
import path from 'path';
const require = createRequire(import.meta.url);

// The ATS SDK keeps its active wallet adapter in an internal DI container.
// lib/ats/sdk.ts reaches it through this alias (same file as the SDK's own
// import, so it is the same singleton). See the comment in lib/ats/sdk.ts.
const atsSdkEsmEntry = require
  .resolve('@hashgraph/asset-tokenization-sdk')
  .replace(/build[\\/]cjs[\\/]src[\\/]index\.js$/, 'build/esm/src/index.js');
const atsInjectable = path.join(path.dirname(atsSdkEsmEntry), 'core', 'injectable', 'Injectable.js');

// hedera-wallet-connect (nested under the ATS SDK) needs @hiero-ledger/proto as a
// peer dependency; npm installs it under apps/web, which the nested package can't see.
const hieroProto = path.dirname(require.resolve('@hiero-ledger/proto/package.json'));

/** @type {import('next').NextConfig} */
const nextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  // outputFileTracingRoot removed to avoid breaking Vercel's tracing on deploy
  webpack: (config, { isServer, webpack }) => {
    // Handle Node.js built-in modules
    config.resolve.fallback = {
      ...config.resolve.fallback,
      fs: false,
      net: false,
      tls: false,
      crypto: require.resolve('crypto-browserify'),
      stream: require.resolve('stream-browserify'),
      url: require.resolve('url'),
      zlib: require.resolve('browserify-zlib'),
      http: false,
      https: false,
      assert: false,
      os: false,
      path: require.resolve('path-browserify'),
      buffer: require.resolve('buffer'),
      util: require.resolve('util'),
    };
    
    // Handle node: scheme imports
    config.resolve.alias = {
      ...config.resolve.alias,
      'ats-sdk-internal/injectable': atsInjectable,
      '@hiero-ledger/proto$': hieroProto,
      'node:buffer': require.resolve('buffer'),
      'node:util': require.resolve('util'),
      'node:crypto': require.resolve('crypto-browserify'),
      'node:stream': require.resolve('stream-browserify'),
      'node:path': require.resolve('path-browserify'),
      'node:fs': false,
      'node:os': false,
      'node:net': false,
      'node:tls': false,
      'node:http': false,
      'node:https': false,
      'node:url': require.resolve('url'),
      'node:zlib': require.resolve('browserify-zlib'),
    };
    
    // Add a plugin to handle node: scheme imports
    config.plugins.push(
      new webpack.NormalModuleReplacementPlugin(
        /^node:/,
        (resource) => {
          const module = resource.request.replace(/^node:/, '');
          if (module === 'buffer') {
            resource.request = require.resolve('buffer');
          } else if (module === 'util') {
            resource.request = require.resolve('util');
          } else if (module === 'crypto') {
            resource.request = require.resolve('crypto-browserify');
          } else if (module === 'stream') {
            resource.request = require.resolve('stream-browserify');
          } else if (module === 'path') {
            resource.request = require.resolve('path-browserify');
          } else if (module === 'url') {
            resource.request = require.resolve('url');
          } else if (module === 'zlib') {
            resource.request = require.resolve('browserify-zlib');
          } else {
            resource.request = false;
          }
        }
      )
    );
    
    // Provide global polyfills (browser bundles only)
    if (!isServer) config.plugins.push(
      new webpack.ProvidePlugin({
        Buffer: ['buffer', 'Buffer'],
        process: 'process/browser',
      })
    );
    
    // Note: @hashgraph/asset-tokenization-contracts used to be listed in
    // `externals` here, which left it undefined in the browser bundle and
    // broke the ATS SDK at runtime. It must be bundled on the client.
    config.externals = [
      ...(config.externals || []),
      'rdf-canonize-native',
      '@mattrglobal/node-bbs-signatures',
      '@mattrglobal/bbs-signatures',
    ];

    // Ignore specific modules that cause issues
    config.plugins.push(
      new webpack.IgnorePlugin({
        resourceRegExp: /@mattrglobal\/(node-)?bbs-signatures/,
      })
    );
    
    return config;
  },
  serverExternalPackages: [
    '@hiero-ledger/sdk',
    '@hiero-ledger/proto',
    '@hashgraph/asset-tokenization-sdk',
    '@hashgraph/sdk',
    '@hashgraph/hedera-custodians-integration',
    '@hashgraph/hedera-wallet-connect',
    '@hashgraph/asset-tokenization-contracts',
  ],
}

export default nextConfig
