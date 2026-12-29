import os from 'os';
import path from 'path';
import webpack from 'webpack';
import CopyWebpackPlugin from 'copy-webpack-plugin';
import child_process from 'child_process';
import { fileURLToPath } from 'url';
import { parseArgs } from 'util';

const __filename = fileURLToPath(import.meta.url); // get the resolved path to the file
const __dirname = path.dirname(__filename); // get the name of the directory

// get git info from command line
const _COMMIT_HASH = child_process.execSync('git rev-parse --short HEAD').toString().trim();
console.info('Commit hash:', _COMMIT_HASH);

// `make build ON_ANDROID=1` runs `vue-cli-service build --os=android`.
// The ESM default export of yargs is its factory, not parsed argv, so the
// previous `import argv from 'yargs'; argv.os` was always undefined and every
// Android build shipped the desktop defaults (aw-android#321).
const { values: cliArgs } = parseArgs({
  args: process.argv.slice(2),
  options: { os: { type: 'string' } },
  strict: false,
  allowPositionals: true,
});
const onAndroid = cliArgs.os === 'android';

// vue-cli sizes thread-loader from os.cpus() (every host core), which ignores a
// cgroup CPU quota. availableParallelism() honours it, so a CPU-limited
// container or agent slot gets as many workers as it has CPU to run them.
const buildWorkers = os.availableParallelism() - 1;

export default {
  parallel: buildWorkers > 0 ? buildWorkers : false,
  pages: {
    index: {
      entry: './src/main.ts',
      template: './index.html',
      templateParameters: {
        cspDefaultSrc: process.env.NODE_ENV === 'production' ? '' : '*:5600 *:5666 ws://*:27180',
      },
    },
  },
  chainWebpack: config => {
    config.plugin('define').tap(options => {
      options[0]['process.env'].VUE_APP_ON_ANDROID = onAndroid;
      return options;
    });
  },
  configureWebpack: {
    // Babel doesn't touch webpack's own loader code. Left alone, that uses optional
    // chaining, and in a browser from before 2020 the page stays blank. The WebView
    // that Android 10 came with is one (Chromium 74, tested in aw-android's CI).
    target: ['web', 'es2019'],
    // sourcemaps are not enabled when `--watch` is used https://github.com/vuejs/vue-cli/issues/1806#issuecomment-832111894
    devtool: 'source-map',
    resolve: {
      alias: {
        '~': path.resolve(__dirname, './src'),
        src: path.resolve(__dirname, './src'),
        assets: path.resolve(__dirname, './src/assets'),
        components: path.resolve(__dirname, './src/components'),
      },
    },
    plugins: [
      new webpack.IgnorePlugin({ resourceRegExp: /^\.\/locale$/, contextRegExp: /moment$/ }),
      // @unicode/unicode-13.0.0/Names uses zlib.gunzipSync which is not polyfilled
      // in webpack 5 browser builds. Exclude it so the require() in validate.ts
      // throws at runtime and the try/catch falls back to no-op name validation.
      new webpack.IgnorePlugin({ resourceRegExp: /^@unicode\/unicode-13\.0\.0/ }),
      new webpack.DefinePlugin({
        PRODUCTION: process.env.NODE_ENV === 'production',
        AW_SERVER_URL: process.env.AW_SERVER_URL,
        COMMIT_HASH: JSON.stringify(_COMMIT_HASH),
        AW_RESEARCH_EDITION: process.env.AW_RESEARCH_EDITION === 'true',
        // Optional JSON preset category sets shipped by this build (see src/util/presetCategories.ts)
        AW_PRESET_CATEGORY_SETS: JSON.stringify(process.env.AW_PRESET_CATEGORY_SETS || ''),
      }),
      new CopyWebpackPlugin({
        patterns: [{ from: 'static/', to: '' }],
      }),
    ],
  },
  devServer: {
    compress: true,
    port: 27180,
    static: {
      directory: path.join(__dirname, 'dist'),
    },
  },
  pwa: {
    name: 'ActivityWatch',
    iconPaths: {
      faviconSVG: null, // SVG won't render without needed fonts etc, so fall back to png
      favicon32: 'logo.png',
      favicon16: 'logo.png',
      appleTouchIcon: 'logo.png',
      //maskIcon: 'logo.png',
      msTileImage: 'logo.png',
    },
    manifestOptions: {
      icons: [
        {
          src: 'logo.png',
          sizes: '512x512',
          type: 'image/png',
        },
      ],
    },
  },
  pluginOptions: {},
  transpileDependencies: [
    // can be string or regex
    'vis-data',
    'vis-timeline',
  ],
};
