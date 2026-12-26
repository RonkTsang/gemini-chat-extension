import { emitBuildInfo, manual, stampChunk } from './scripts/dev-build'
import { defineConfig } from 'wxt';
import type { WxtViteConfig } from 'wxt';
import svgr from 'vite-plugin-svgr';
import removeConsole from 'vite-plugin-remove-console';
import { visualizer } from 'rollup-plugin-visualizer';

type WxtVitePlugin = NonNullable<WxtViteConfig['plugins']>[number]

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react', '@wxt-dev/i18n/module'],
  srcDir: 'src',
  outDirTemplate: manual ? 'chrome-mv3-manual-stage' : undefined,
  hooks: {
    'build:manifestGenerated'(wxt) {
      if (wxt.config.mode === 'development' && wxt.config.browser === 'chrome') emitBuildInfo(wxt.config.outDir)
    },
  },
  vite: (configEnv) => ({
    define: {
      global: 'globalThis',
    },
    plugins: [
      configEnv.mode === 'development' ? { name: 'gpk-stamp', renderChunk: stampChunk } : undefined,
      svgr() as unknown as WxtVitePlugin,
      configEnv.mode === 'production' ? removeConsole({ includes: ['log'] }) as unknown as WxtVitePlugin : undefined,
      process.env.ANALYZE === 'true' ? visualizer({
        open: true,
        filename: '.output/stats.html',
        gzipSize: true,
        brotliSize: true,
      }) as unknown as WxtVitePlugin : undefined,
    ].filter((plugin): plugin is WxtVitePlugin => Boolean(plugin)),
    esbuild: {
      charset: 'ascii',
    },
  }),
  manifest: (env) => {
    const isProduction = env.mode === 'production';

    // Support dynamic version from CI/CD pipeline (dry-run)
    // Falls back to package.json version for local development
    const version = process.env.RELEASE_VERSION || require('./package.json').version;

    const manifest: any = {
      name: "Gemini Power Kit: Your Essential Companion",
      version: version,
      default_locale: "en",
      permissions: [
        "storage"
      ],
      optional_permissions: [
        "notifications",
        "webRequest",
        "offscreen"
      ],
      optional_host_permissions: [
        "*://gemini.google.com/*"
      ],
      web_accessible_resources: [
        {
          resources: [
            "url-monitor-main-world.js",
            "theme-sync-main-world.js",
            "gemini-rpc-main-world.js",
            "icon/512.png",
          ],
          matches: ["*://gemini.google.com/*"]
        }
      ]
    };

    if (env.browser === 'firefox') {
      delete manifest.optional_permissions
      manifest.permissions.push(
        'notifications',
        'webRequest',
        'webRequestBlocking',
        '*://gemini.google.com/*',
      )
      manifest.browser_specific_settings = {
        gecko: {
          id: 'gemini-power-kit-ff@ronktsang.com',
          strict_min_version: '140.0',
          data_collection_permissions: {
            required: ['none'],
            optional: [],
          },
        },
      }
    }

    if (!isProduction) {
      manifest.name = `🔴 ${manifest.name}`
    }

    if (manual && !isProduction) {
      manifest.name = '[Manual] ' + manifest.name
      manifest.commands = { 'gpk-reload': { description: 'Reload GPK manual build', suggested_key: { default: 'Alt+Shift+R' } } }
    }
    return manifest
  },
});
