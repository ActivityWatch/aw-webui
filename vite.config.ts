import { execSync } from 'node:child_process';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { VitePWA } from 'vite-plugin-pwa';

// A JavaScript expression, like every value in `define`.
const commitHash = (): string => {
  if (process.env.COMMIT_HASH) return process.env.COMMIT_HASH;
  try {
    return JSON.stringify(execSync('git rev-parse --short HEAD').toString().trim());
  } catch {
    return JSON.stringify('unknown');
  }
};

export default defineConfig(({ mode }) => {
  const PRODUCTION = mode === 'production';
  const CSP = PRODUCTION ? '' : '*:5600 *:5666 ws://*:27180';

  // Sets the CSP
  const setCsp = (): Plugin => {
    return {
      name: 'set-csp',
      transformIndexHtml(html: string) {
        const pattern = '<%= htmlWebpackPlugin.options.templateParameters.cspDefaultSrc %>';
        // check if the pattern exists in the html, if not, throw error
        if (!html.includes(pattern)) {
          throw new Error(`Could not find pattern ${pattern} in the html file`);
        }
        // index.html uses the placeholder in both default-src and connect-src.
        return html.replaceAll(pattern, CSP);
      },
    };
  };

  // Auto-injects /src/main.ts into index.html on a new line after the one which has VITE_AUTOINJECT
  const autoInject = (): Plugin => {
    return {
      name: 'auto-inject',
      transformIndexHtml: {
        order: 'pre',
        handler(html: string) {
          const pattern = /<!--.*VITE_AUTOINJECT.*-->/;
          // check if the pattern exists in the html, if not, throw error
          if (!pattern.test(html)) {
            throw new Error(`Could not find pattern ${pattern} in the html file`);
          }
          return html.replace(
            pattern,
            '<!-- Vite injected! --><script type="module" src="/src/main.ts"></script>'
          );
        },
      },
    };
  };

  // Return the configuration
  return {
    plugins: [
      setCsp(),
      autoInject(),
      vue({
        // Disable asset URL transformation — the logo is served at runtime by aw-server,
        // not bundled at build time. Using a targeted allowlist (Greptile suggestion)
        // doesn't work because /logo.png is an absolute runtime path, not a local asset.
        template: {
          transformAssetUrls: false,
          // Pug leaves no whitespace but what is meant, such as "for " before a date.
          compilerOptions: { whitespace: 'preserve' },
        },
      }),
      VitePWA({
        // No service worker on the dev server (the webpack build only registered
        // one in production): under TestCafe's proxy it hangs every navigation
        // after the first page load, failing the e2e screenshot tests.
        devOptions: {
          enabled: false,
        },
        // NOTE: logo.png is gitignored — it is copied from the aw-media package at release build
        // time. The PWA manifest references it but it doesn't need to be present during dev builds.
        // aw-server-rust serves a fixed list of paths, which has manifest.json but not
        // manifest.webmanifest or registerSW.js. The service worker is not registered:
        // it would keep showing the old interface after an ActivityWatch update.
        manifestFilename: 'manifest.json',
        injectRegister: false,
        manifest: {
          name: 'ActivityWatch',
          short_name: 'ActivityWatch',
          description: 'Automatically track your computer usage',
          theme_color: '#ffffff',
          icons: [
            {
              src: 'logo.png',
              sizes: '512x512',
              type: 'image/png',
            },
          ],
        },
        // Don't fail the build if the logo isn't present (it's provided at runtime by aw-media)
        includeAssets: [],
      }),
    ],
    optimizeDeps: {
      // Scan every source file for dependencies at startup. By default Vite only
      // follows index.html and discovers the dependencies of lazily loaded routes
      // on first visit, then re-optimizes and force-reloads the page, which on a
      // cold cache (e.g. in CI) leaves views stuck loading.
      entries: ['index.html', 'src/**/*.{vue,js,ts}'],
    },
    server: {
      host: '127.0.0.1',
      port: 27180,
      // TODO: Fix this.
      // Breaks a bunch of style-related stuff etc.
      // We'd need to move in the entire CSP config in here (not just the default-src) if we want to use this.
      //headers: {
      //  'Content-Security-Policy': PRODUCTION ? "default-src 'self'" : "default-src 'self' *:5666",
      //},
    },
    css: {
      preprocessorOptions: {
        scss: {
          // Bootstrap 5 still uses @import and the older color functions.
          quietDeps: true,
          silenceDeprecations: ['import', 'global-builtin', 'color-functions'],
        },
      },
    },
    build: {
      // The WebView that Android 10 came with is Chromium 74, which can't read newer
      // syntax (tested in aw-android's CI and by scripts/check-bundle-syntax.mjs).
      target: ['es2019', 'chrome74'],
      rollupOptions: {
        output: {
          // The folders aw-server-rust serves. It answers 404 for vite's default assets/.
          entryFileNames: 'js/[name]-[hash].js',
          chunkFileNames: 'js/[name]-[hash].js',
          assetFileNames: asset => {
            if (asset.names.some(name => name.endsWith('.css')))
              return 'css/[name]-[hash][extname]';
            if (asset.names.some(name => /\.(woff2?|ttf|eot|otf)$/.test(name)))
              return 'fonts/[name]-[hash][extname]';
            return 'static/[name]-[hash][extname]';
          },
          // Split the large vendor libraries out of the entry chunk. Without this the
          // `index` chunk is ~2.1 MB, which exceeds workbox's default 2 MiB
          // `maximumFileSizeToCacheInBytes` and makes vite-plugin-pwa fail the build.
          manualChunks(id: string) {
            if (!id.includes('/node_modules/')) return;
            if (/\/node_modules\/(bootstrap-vue|bootstrap|popper\.js|portal-vue)\//.test(id))
              return 'vendor-bootstrap';
            if (/\/node_modules\/(core-js|regenerator-runtime)\//.test(id))
              return 'vendor-polyfills';
            if (/\/node_modules\/(moment|luxon|vue-datetime)\//.test(id)) return 'vendor-datetime';
            if (/\/node_modules\/lodash\//.test(id)) return 'vendor-lodash';
          },
        },
      },
    },
    publicDir: './static',
    resolve: {
      alias: [
        { find: '~', replacement: path.resolve(__dirname, 'src') },
        // moment's languages belong to this copy of it, not to its ES module.
        { find: /^moment$/, replacement: 'moment/moment.js' },
      ],
    },
    define: {
      PRODUCTION,
      AW_SERVER_URL: process.env.AW_SERVER_URL,
      COMMIT_HASH: commitHash(),
      AW_RESEARCH_EDITION: process.env.AW_RESEARCH_EDITION === 'true',
      // Optional JSON preset category sets shipped by this build (see src/util/presetCategories.ts)
      AW_PRESET_CATEGORY_SETS: JSON.stringify(process.env.AW_PRESET_CATEGORY_SETS || ''),
      'process.env.VUE_APP_ON_ANDROID': JSON.stringify(Boolean(process.env.VUE_APP_ON_ANDROID)),
    },
  };
});
