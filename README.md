# aw-webui

A web-based UI for ActivityWatch, built with Vue.js

[![Build Status](https://github.com/ActivityWatch/aw-webui/workflows/Build/badge.svg)](https://github.com/ActivityWatch/aw-webui/actions)
[![Coverage Status](https://codecov.io/gh/ActivityWatch/aw-webui/branch/master/graph/badge.svg)](https://codecov.io/gh/ActivityWatch/aw-webui)
[![Known Vulnerabilities](https://snyk.io/test/github/ActivityWatch/aw-webui/badge.svg)](https://snyk.io/test/github/ActivityWatch/aw-webui)

## Getting started

Getting started with setting up the development environment is pretty straightforward:

```bash
# Start an instance of aw-server running in testing mode (on port 5666, with a separate database),
# This is what the web UI will connect to by default when run in development mode.
aw-qt --testing
# or, to run without watchers:
aw-server --testing

# Install dependencies
npm install
# or, to get exact versions of dependencies:
npm ci

# start aw-webui in dev mode
npm run serve
```

Alternatively, you can run `make dev` to install dependencies and serve the application locally.

You might have to configure CORS for it to work, see the CORS section below.

You may also want to generate fake data so you have something to test with, see: https://github.com/ActivityWatch/aw-fakedata/

## Building

To build the production bundle, simply run the following:

```bash
# Install dependencies
npm ci

# Build for production
npm run build
```

## Using a pre-release with your main install

**Note:** Running a development version of aw-webui with an old aw-server can lead to issues due to version incompatibilities.

### By copying the web-assets to your main install

You can run a development version of aw-webui with your main version of ActivityWatch by building it (or fetching the latest build from CI) and replacing the contents of the `static` directory of your aw-server (or aw-server-rust) installation. For simplicity, back up the original directory for easier switching back.

The assets are stored in the following directories (relative to your installation directory), depending on if you use aw-server-python (default) or aw-server-rust:

 - aw-server-python: `activitywatch/aw-server/aw_server/static/`
 - aw-server-rust: `activitywatch/aw-server-rust/static/`

You can copy the assets manually from your `make build` or `npm run build` output to the above locations.

Once you've put the files in the directories, you may have to do a hard refresh in your browser to invalidate any stale caches.

### Using `--webpath` with aw-server-rust

Instead of copying files, `aw-server-rust` supports loading the web UI from a custom path via the `--webpath` flag. This is especially useful on platforms where the server bundles static assets into the executable (e.g. Windows):

```bash
# Point aw-server-rust to your local build output
aw-server-rust --webpath /path/to/aw-webui/dist
```

This avoids having to copy files and makes it easy to switch between development and production builds.

### Using your main install's data

If you want to actively iterate on `aw-webui` with your local production data (with your production server running), you'll want to use a development build, automatically update it, and connect to your production data. To do this, in `aw-webui` source directory, in one terminal window run:

```bash
AW_SERVER_URL="'http://localhost:5600'" npx vue-cli-service build --watch --dest=../aw-server/static
```

If you want to add `debugger` statements in your code and otherwise break linting rules, you'll need to add a `--skip-plugins=no-debugger` to that command.
Then, in another terminal (with your venv activated) run:

```shell
python3 -m http.server --bind 127.0.0.1 27180 --directory ../aw-server/static
```

### Shipping preset categories in a build

Distributions that need their own categorization scheme (a research build, a
company-wide deployment, ...) can ship one or more *preset category sets* with
the bundle, instead of patching the built-in defaults:

```bash
AW_PRESET_CATEGORY_SETS="$(cat mypreset.json)" npm run build
```

where `mypreset.json` holds a list of category sets (the same shape the
categorization settings page imports/exports):

```json
[
  {
    "id": "mypreset",
    "categories": [
      {
        "name": ["Work"],
        "rule": { "type": "regex", "regex": "^Work$" },
        "data": { "color": "#0F0" }
      }
    ]
  }
]
```

When a build ships presets, the **first** preset in the list is active by
default on installs with no stored categorization. Remaining presets are
available in Settings → Categorization for the user to enable. Users who
already configured categories keep theirs — presets only show up as additional
sets. A set the user has edited and saved always wins over the preset definition
with the same id.

Embedders that can set a global before the app boots (Tauri, Android WebView,
custom launchers) may instead assign the same payload to
`window.__AW_PRESET_CATEGORY_SETS__`, which avoids rebuilding the bundle.

**Regex compatibility note**: preset regexes are validated against JavaScript
syntax, but they are also passed to the Python-backed categorization engine for
server-side queries. Use patterns compatible with both engines: basic groups,
quantifiers, character classes, and anchors are safe. Avoid JS-only
constructs such as named-capture-group syntax (`(?<name>...)`) — use the
Python form (`(?P<name>...)`) or omit named groups entirely.

Malformed presets are logged and ignored rather than breaking the UI.
See `src/util/presetCategories.ts`.

## Unreleased: browser-aware categorization

On servers that support `merge_subwatcher_fields`, desktop queries that supply
browser buckets and enable categorization now copy browser `url` and `$domain`
onto window time before applying category rules. Older servers retain the previous
behavior. Stopwatch time is not enriched; incognito browser events are excluded
from this merge, and existing window-watcher fields take precedence.

- **Existing totals can change.** Rules with blank match fields inspect every
  string field, now including browser URLs and domains. For example, an unanchored
  `vim` expression also matches `vimeo.com`, and `ActivityWatch|aw-` can match a URL
  containing `aw-`. Restrict rules to `app`/`title` to retain their previous match
  surface. This change does not rewrite stored events or category rules.
- **Title hiding is not a cross-bucket privacy boundary.** `--exclude-title`,
  `--exclude-titles`, and privacy filters targeting only window events do not
  remove the separate browser history. This merge can attach its URL to window
  time whose title was hidden/redacted. `base_wins` does not prevent this when
  the window event has no URL. Filter sensitive browser data at collection or
  in the browser bucket as well; hiding only a window title is insufficient.
- **Edge v0.6.0 extension limitation.** That extension can identify Edge as
  Chrome. Edge time may miss enrichment, and simultaneous Chrome use can receive
  Edge URLs from the shared bucket. ActivityWatch/aw-watcher-web#262 fixes browser
  identification for a future extension release; overriding the browser name to
  `edge` in extension settings separates newly collected events, not old data.
- **Android.** Android app events have no window title, so without a URL all time
  in a browser falls into one category. The Activity view now copies the URL from
  the device's browser buckets (such as `aw-watcher-android-web`) onto the app
  events of known browser packages. Browser time without a recorded URL keeps the
  category of the browser app. These URLs are recorded without `https://`, and
  regex rules are case-sensitive by default: use `youtube\.com`, not `YouTube`.
  iOS ScreenTime imports are not enriched.
- **Coverage is caller-dependent.** Only queries passing browser buckets are
  enriched; this does not add URL categorization to every view. The rule-editor
  `url`/`$domain` field picker is a separate stacked change,
  [ActivityWatch/aw-webui#1171](https://github.com/ActivityWatch/aw-webui/pull/1171).

## Tests

Tests can be run with:

```bash
npm test
```

The Sunburst Clock uses local wall-clock coordinates, even when the reporting
day starts after midnight. On DST changes, missing local hours remain empty
and repeated local hours overlap on the same dial sector. Arcs split at offset
transitions; event data and elapsed hover durations are unchanged. The query
window still runs from the selected start to the same time on the next calendar
day (not a fixed 24 elapsed hours).

Run its deterministic DST regressions in a separate timezone-configured process
(the CI test matrix also runs this command):

```bash
TZ=Europe/Stockholm npm test -- --selectProjects jsdom --runInBand --coverage=false --runTestsByPath test/unit/SunburstClockGeometry.test.ts test/unit/SunburstClockMounted.test.ts test/unit/SunburstClock.test.ts
```

There are also E2E tests. You need to have an aw-server and the web UI running in development mode (with `npm run serve`, as instructed above). After you have that setup, you can run the tests with:

```bash
make test-e2e
```

## Development

### CORS

For development, you'll also have to add/change CORS configuration in the `aw-server` configs by adding `cors_origins = http://localhost:27180` to your
configuration file `/activitywatch/aw-server/aw-server.toml` under respective sections (`server-testing` section when running server in testing mode).

### Code structure

One of the first things that happen in the application is the execution of `src/main.js`. This loads things such as bootstrap-vue and a bunch of other stuff that's globally used (filters, resources).

The main.js file then loads the `src/App.vue` file, which is the root component of the application.
