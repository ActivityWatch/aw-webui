/* global fixture */
/* eslint jest/no-test-callback: "off" */
/* eslint jest/expect-expect: "off" */

import { RequestHook, Selector } from 'testcafe';
import { RequestLogger } from 'testcafe';

const MAX_REFRESH = 2; // the max number of times to refresh if "Loading..." dosent go away
const REFRESH_TIMEPERIOD = 5000; //ms - refresh page after waiting for this amount of ms for "Loading..." to disappear
const MAX_WAIT_TIME = 20000; //ms - max time to wait for "Loading..." to disappear after all refreshes

// Defaults target the dev setup (webui dev server + `aw-server --testing`).
// AW_E2E_BASE_URL points the suite at a server that serves a production webui
// build itself, such as a packaged release bundle on :5600 or :5667. A production
// build calls the API on its own origin, so the API URL follows the base URL
// unless AW_E2E_API_URL overrides it. Trailing slashes are stripped because every
// use appends a path starting with `/`.
const stripSlash = (url: string) => url.replace(/\/+$/, '');
const baseURL = stripSlash(process.env.AW_E2E_BASE_URL || 'http://127.0.0.1:27180');
const apiURL = stripSlash(
  process.env.AW_E2E_API_URL || process.env.AW_E2E_BASE_URL || 'http://127.0.0.1:5666'
);
const HTTPLogger = RequestLogger(/^(?:(?!\.js|\.css|\.png|\.woff2).)+$/, {
  logRequestHeaders: true,
  logResponseHeaders: true,
  logRequestBody: true,
  logResponseBody: true,
  stringifyRequestBody: true,
  stringifyResponseBody: true,
});

async function hide_devonly(t) {
  // Hide all devonly-elements
  const $hidedevonly = Selector('.hide-devonly');
  for (let i = 0; i < (await $hidedevonly.count); i++) {
    await t.click($hidedevonly.nth(i));
  }
}

async function waitForLoading(t) {
  // Waits for all "Loading..." texts to disappear from page.
  // If it takes longer than 10s, it will fail.
  let $loading,
    refresh_count = 0;

  console.log('Waiting for loading to disappear...');
  let start = Date.now();
  do {
    $loading = await Selector('.aw-loading, text', { timeout: 500 }).withText(/Loading[.]{3}/g)();

    // Useful for debugging:
    if ($loading) {
      console.log(`Found loading element with contents - "${$loading.textContent}"`);

      if (Date.now() - start > REFRESH_TIMEPERIOD && refresh_count < MAX_REFRESH) {
        console.log('Refreshing page....');
        await t.eval(() => location.reload());
        refresh_count++;
        start = Date.now();
      }

      // If taking >20s, throw an error
      if (Date.now() - start > MAX_WAIT_TIME && refresh_count >= MAX_REFRESH) {
        console.log(await t.getBrowserConsoleMessages());
        console.log(JSON.stringify(HTTPLogger.requests, null, '\t'));
        throw new Error('Timeout while waiting for loading to disappear');
      }
      await t.wait(500);
    }
  } while ($loading);

  await t.wait(500); // wait an extra 500ms, just in case a visualization is still rendering
  console.log('Loading is gone!');
}

async function checkNoError(t) {
  const $error = Selector('div.alert').withText(/[Ee]rror/g);
  try {
    await t.expect(await $error.count).eql(0);
  } catch (e) {
    console.log('Errors found: ' + (await $error.textContent));
    throw e;
  }
}

async function checkNoHorizontalOverflow(t) {
  await t
    .expect(Selector('html').scrollWidth)
    .lte(await t.eval(() => document.documentElement.clientWidth));
}

// Set theme in both localStorage and the server settings, then reload.
// The settings store (ensureLoaded) gives server values priority over localStorage
// (used.has(key) guard), so localStorage alone cannot override a persisted server
// value. Saving to the API first ensures the reload picks up the requested theme.
async function applyTheme(t, theme) {
  await t.eval(
    () => {
      window.localStorage.setItem('theme', theme);
      // The API the webui talks to (see apiURL), not the webui dev server at
      // baseURL, which does not proxy /api requests.
      return fetch(`${apiURL}/api/0/settings/theme`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(theme),
      }).then(response => {
        if (!response.ok) {
          throw new Error(`Saving screenshot theme failed: HTTP ${response.status}`);
        }
      });
    },
    { dependencies: { theme, apiURL } }
  );
  await t.eval(() => location.reload());
  // App.vue only renders the wrapper after settings have loaded and the theme
  // link has been applied. Wait for that, not a fixed delay that can race startup.
  await t.expect(Selector('#wrapper').visible).ok();
  // TestCafe's types don't carry custom DOM properties over to the returned selector.
  const darkStylesheet: any = Selector('head link[href="/dark.css"]').addCustomDOMProperties({
    loaded: link => !!(link as HTMLLinkElement).sheet,
  });
  await t.expect(darkStylesheet.exists).eql(theme === 'dark');
  if (theme === 'dark') {
    await t.expect(darkStylesheet.loaded).ok();
  }
}

const logJsErrorCode = `
  window.addEventListener('error', function (e) {
      console.error(e.message);
  });`;

// ─── Home view ─────────────────────────────────────────────────────────────
// 4-cell matrix: light/dark × desktop/mobile (360×800)

fixture(`Home view`).page(baseURL);

// Log JS errors even if --skip-js-errors is given
// From: https://stackoverflow.com/a/59856422/965332
test.clientScripts({
  content: logJsErrorCode,
})(`Skip error but log it`, async t => {
  console.log(await t.getBrowserConsoleMessages());
});

test('Screenshot home: light desktop', async t => {
  await applyTheme(t, 'light');
  await hide_devonly(t);
  await t.takeScreenshot({
    path: 'home.png',
    fullPage: true,
  });
});

test('Screenshot home: dark desktop', async t => {
  await applyTheme(t, 'dark');
  await hide_devonly(t);
  await t.takeScreenshot({
    path: 'home-dark.png',
    fullPage: true,
  });
});

test('Screenshot home: light mobile', async t => {
  await applyTheme(t, 'light');
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await t.takeScreenshot({
    path: 'home-mobile.png',
    fullPage: true,
  });
});

test('Screenshot home: dark mobile', async t => {
  await applyTheme(t, 'dark');
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await t.takeScreenshot({
    path: 'home-dark-mobile.png',
    fullPage: true,
  });
});

// Dark drawer: click the toggle so the side-drawer appears in the dark screenshot.
// This is the regression the matrix exists to catch — a dark-mode drawer styling
// defect is invisible in any capture that never opens the drawer.
test('Screenshot home: dark mobile drawer open', async t => {
  await applyTheme(t, 'dark');
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await t.click(Selector('[data-testid="nav-drawer-toggle"]'));
  await t.expect(Selector('[data-testid="nav-drawer"]').visible).ok({ timeout: 3000 });
  await t.takeScreenshot({
    path: 'home-dark-mobile-drawer.png',
    fullPage: true,
  });
});

// ─── Activity view ──────────────────────────────────────────────────────────
// 4-cell matrix: light/dark × desktop/mobile

// Slow only the refresh queries so even a fast loopback server paints progress.
// Keep the real data and response order under the app's control.
class SlowQueries extends RequestHook {
  constructor() {
    super([/\/api\/0\/query/]);
  }

  async onRequest() {
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  async onResponse() {
    // Leave the actual server response untouched.
  }
}

async function checkActivityRefresh(t, dark: boolean) {
  // Start with a populated chart. A cold load also moves the tabs as the
  // chart arrives. CLS ignores movement shortly after the refresh click.
  // A full-page screenshot can leave the viewport scrolled to the bottom.
  // Refresh from the top, where the button and tabs are actually visible.
  await t.scroll(0, 0);
  const slowQueries = new SlowQueries();
  await t.addRequestHooks(slowQueries);
  const result = await t.eval(() => {
    const tabsTop = () =>
      document.querySelector('.activity-view-navigation').getBoundingClientRect().top;
    const initial = tabsTop();
    let jump = 0;
    let peak = -1;
    let settled = 0;
    const start = performance.now();
    document
      .querySelector<HTMLButtonElement>('.activity-toolbar button[aria-label="Refresh"]')
      .click();
    return new Promise((resolve, reject) => {
      function sample() {
        try {
          const bar = document.querySelector<HTMLElement>('.progress');
          jump = Math.max(jump, Math.abs(tabsTop() - initial));
          if (bar && bar.offsetHeight) {
            // Composite the track over the page. A pale track on the dark
            // surface flashes even if it's gone by the settled screenshot.
            const channels = el =>
              getComputedStyle(el)
                .backgroundColor.match(/[\d.]+/g)
                .map(Number);
            const [r, g, b, opacity = 1] = channels(bar);
            const [br, bg, bb] = channels(document.body);
            const brightness = (r + g + b) * opacity + (br + bg + bb) * (1 - opacity);
            peak = Math.max(peak, brightness / 3);
            settled = 0;
          } else if (peak >= 0 && ++settled >= 4) {
            resolve({ jump, peak });
            return;
          }
          if (performance.now() - start > 10000) {
            reject(
              new Error(peak >= 0 ? 'Progress never cleared' : 'No visible progress on refresh')
            );
            return;
          }
          requestAnimationFrame(sample);
        } catch (error) {
          reject(error);
        }
      }
      requestAnimationFrame(sample);
    });
  });
  await t.removeRequestHooks(slowQueries);
  if (dark) {
    await t.expect(result.peak).lt(180, 'Pale progress track on dark Activity page');
  }
  await t.expect(result.jump).lte(1, 'Activity tabs moved while refreshing');
  await checkNoError(t);
}

fixture(`Activity view`).page(`${baseURL}/#/activity/fakedata`).requestHooks(HTTPLogger);

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot activity: light desktop', async t => {
  await applyTheme(t, 'light');
  await hide_devonly(t);
  await waitForLoading(t);
  await t.takeScreenshot({
    path: 'activity.png',
    fullPage: true,
  });
  await checkNoError(t);
  await checkActivityRefresh(t, false);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot activity: dark desktop', async t => {
  await applyTheme(t, 'dark');
  await hide_devonly(t);
  await waitForLoading(t);
  await t.takeScreenshot({
    path: 'activity-dark.png',
    fullPage: true,
  });
  await checkNoError(t);
  await checkActivityRefresh(t, true);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot activity: light mobile', async t => {
  await applyTheme(t, 'light');
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await waitForLoading(t);
  await t.takeScreenshot({
    path: 'activity-mobile.png',
    fullPage: true,
  });
  await checkNoError(t);
  await checkActivityRefresh(t, false);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot activity: dark mobile', async t => {
  await applyTheme(t, 'dark');
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await waitForLoading(t);
  await t.takeScreenshot({
    path: 'activity-dark-mobile.png',
    fullPage: true,
  });
  await checkNoError(t);
  await checkActivityRefresh(t, true);
});

// A day the fake data doesn't reach: a new install, or just after midnight.
// The "no window events" notice above the tabs must stay put on refresh too.
const emptyDay = new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString().slice(0, 10);

fixture(`Activity view: empty day`)
  .page(`${baseURL}/#/activity/fakedata/day/${emptyDay}`)
  .requestHooks(HTTPLogger);

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot activity: empty day', async t => {
  await applyTheme(t, 'light');
  await hide_devonly(t);
  await waitForLoading(t);
  await t
    .expect(Selector('[data-testid="activity-diagnostic"]').visible)
    .ok('Empty day shows no notice', { timeout: 10000 });
  await t.takeScreenshot({
    path: 'activity-empty-day.png',
    fullPage: true,
  });
  await checkActivityRefresh(t, false);
});

// ─── Timeline view ──────────────────────────────────────────────────────────
// Kept as a single fixture; the mobile-overflow test already covers the mobile
// layout assertion, and timeline-initial.png captures the loading state.

const timelineBucketURL = `${apiURL}/api/0/buckets/aw-watcher-window_timeline-e2e-${process.pid}`;

fixture(`Timeline view`)
  .page(`${baseURL}/#/timeline`)
  .requestHooks(HTTPLogger)
  .beforeEach(async t => {
    // Generated fake data only covers daytime. Seed a recent, wide-enough event
    // so the 12h tooltip assertion also works overnight or with old fake data.
    const bucket = await t.request.post(timelineBucketURL, {
      body: {
        type: 'currentwindow',
        client: 'aw-watcher-window',
        hostname: 'timeline-e2e',
      },
    });
    await t.expect(bucket.status).eql(200);
    const events = await t.request.post(`${timelineBucketURL}/events`, {
      body: [
        {
          timestamp: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
          duration: 30 * 60,
          data: { app: 'Timeline fixture', title: 'Tooltip screenshot event' },
        },
      ],
    });
    await t.expect(events.status).eql(200);
    // Matrix tests persist their theme on the server; keep Timeline captures light.
    // Reload after seeding so the bucket store discovers the new bucket.
    await applyTheme(t, 'light');
  })
  .afterEach(async t => {
    const response = await t.request.delete(timelineBucketURL);
    await t.expect(response.status).eql(200);
  });

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot the timeline view', async t => {
  // The preceding activity capture leaves the shared browser at mobile width.
  await t.resizeWindow(1280, 800);
  await hide_devonly(t);
  await t.takeScreenshot({
    path: 'timeline-initial.png',
    fullPage: true,
  });
  await waitForLoading(t);
  await t
    .click(Selector('label').withText('12h'))
    .expect(Selector('input[value="43200"]').checked)
    .eql(true);
  // Tooltips are built on hover. Items just outside the window are also in
  // the DOM, so pick one that is fully on screen, and hover again if the 12h
  // reload replaced it under the cursor.
  const visibleItem = Selector('.vis-item.vis-range').filter(node => {
    const rect = node.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= window.innerWidth && rect.width >= 10;
  });
  const tooltip = Selector('.vis-tooltip');
  const tooltipText = async () => ((await tooltip.exists) ? await tooltip.innerText : '');
  for (let i = 0; i < 5 && !(await tooltipText()).includes('Duration'); i++) {
    await t.hover(visibleItem).wait(1000);
  }
  await t.expect(await tooltipText()).contains('Duration');

  await t.takeScreenshot({
    path: 'timeline.png',
    fullPage: true,
  });
  await checkNoError(t);
});

test('Timeline has no horizontal page overflow on mobile', async t => {
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await waitForLoading(t);
  await checkNoHorizontalOverflow(t);

  // Debugging
  // console.log(await t.getBrowserConsoleMessages());
  // console.log(JSON.stringify(HTTPLogger.requests, null, '\t'));
});

// ─── Buckets view ───────────────────────────────────────────────────────────
// 4-cell matrix: light/dark × desktop/mobile

fixture(`Buckets view`).page(`${baseURL}/#/buckets/`).requestHooks(HTTPLogger);

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot buckets: light desktop', async t => {
  await applyTheme(t, 'light');
  await hide_devonly(t);
  await t.wait(1000);
  await t.takeScreenshot({
    path: 'buckets.png',
    fullPage: true,
  });
  await checkNoError(t);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot buckets: dark desktop', async t => {
  await applyTheme(t, 'dark');
  await hide_devonly(t);
  await t.wait(1000);
  await t.takeScreenshot({
    path: 'buckets-dark.png',
    fullPage: true,
  });
  await checkNoError(t);
});

test('Buckets have no horizontal page overflow on mobile', async t => {
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  // Wait for the async bucket list (Buckets.vue mounted -> loadBuckets()) to
  // render before measuring layout. A fixed wait can elapse before the response
  // arrives, making the overflow check pass vacuously against an empty list.
  await t
    .expect(Selector('.bucket-row').count)
    .gt(0, 'bucket rows should render', { timeout: 10000 });
  await checkNoHorizontalOverflow(t);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot buckets: light mobile', async t => {
  await applyTheme(t, 'light');
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await t.wait(1000);
  await t.takeScreenshot({
    path: 'buckets-mobile.png',
    fullPage: true,
  });
  await checkNoError(t);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot buckets: dark mobile', async t => {
  await applyTheme(t, 'dark');
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await t.wait(1000);
  await t.takeScreenshot({
    path: 'buckets-dark-mobile.png',
    fullPage: true,
  });
  await checkNoError(t);
});

// ─── Settings view ──────────────────────────────────────────────────────────
// 4-cell matrix: light/dark × desktop/mobile

fixture(`Settings view`).page(`${baseURL}/#/settings/`).requestHooks(HTTPLogger);

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot settings: light desktop', async t => {
  await applyTheme(t, 'light');
  await hide_devonly(t);
  await t.takeScreenshot({
    path: 'settings.png',
    fullPage: true,
  });
  await checkNoError(t);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot settings: dark desktop', async t => {
  await applyTheme(t, 'dark');
  await hide_devonly(t);
  await t.takeScreenshot({
    path: 'settings-dark.png',
    fullPage: true,
  });
  await checkNoError(t);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot settings: light mobile', async t => {
  await applyTheme(t, 'light');
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await t.takeScreenshot({
    path: 'settings-mobile.png',
    fullPage: true,
  });
  await checkNoError(t);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot settings: dark mobile', async t => {
  await applyTheme(t, 'dark');
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await t.takeScreenshot({
    path: 'settings-dark-mobile.png',
    fullPage: true,
  });
  await checkNoError(t);
});

// ─── Stopwatch view ─────────────────────────────────────────────────────────
// 4-cell matrix: light/dark × desktop/mobile

fixture(`Stopwatch view`).page(`${baseURL}/#/stopwatch/`).requestHooks(HTTPLogger);

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot stopwatch: light desktop', async t => {
  await applyTheme(t, 'light');
  await hide_devonly(t);
  await waitForLoading(t);
  await t.takeScreenshot({
    path: 'stopwatch.png',
    fullPage: true,
  });
  await checkNoError(t);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot stopwatch: dark desktop', async t => {
  await applyTheme(t, 'dark');
  await hide_devonly(t);
  await waitForLoading(t);
  await t.takeScreenshot({
    path: 'stopwatch-dark.png',
    fullPage: true,
  });
  await checkNoError(t);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot stopwatch: light mobile', async t => {
  await applyTheme(t, 'light');
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await waitForLoading(t);
  await t.takeScreenshot({
    path: 'stopwatch-mobile.png',
    fullPage: true,
  });
  await checkNoError(t);
});

test.clientScripts({
  content: logJsErrorCode,
})('Screenshot stopwatch: dark mobile', async t => {
  await applyTheme(t, 'dark');
  await t.resizeWindow(360, 800);
  await hide_devonly(t);
  await waitForLoading(t);
  await t.takeScreenshot({
    path: 'stopwatch-dark-mobile.png',
    fullPage: true,
  });
  await checkNoError(t);
});
