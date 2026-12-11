// Real-build visual smoke test with synthetic activity only.
// node test/visual/period-categories.cjs [base URL] [output dir]
// PLAYWRIGHT_MODULE and CHROMIUM_PATH may select an installed browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const baseURL = process.argv[2] || 'http://127.0.0.1:27181';
const output = process.argv[3] || 'screenshots/period-categories';

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    for (const width of [1280, 393]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      // All 31 fixture periods must have started, regardless of the run date.
      await page.clock.setFixedTime(new Date('2026-12-10T12:00:00Z'));
      const errors = [];
      let categoryQueries = 0;
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/api/0/**', async route => {
        const request = route.request();
        const pathname = new URL(request.url()).pathname;
        let body = {};
        if (pathname.endsWith('/info'))
          body = { hostname: 'demo-device', version: 'v0.14.3', testing: true };
        else if (pathname.endsWith('/settings'))
          body = {
            classes: [
              { name: ['Work'], rule: { type: 'none' }, data: { color: '#4b8ac6' } },
              { name: ['Media'], rule: { type: 'none' }, data: { color: '#df9065' } },
              { name: ['Social'], rule: { type: 'none' }, data: { color: '#8f78b9' } },
            ],
            views: [
              {
                id: 'summary',
                name: 'Summary',
                elements: [
                  { type: 'top_apps', size: 6 },
                  { type: 'top_categories', size: 6 },
                ],
              },
            ],
          };
        else if (pathname.endsWith('/buckets/'))
          body = Object.fromEntries(
            [
              ['window', 'currentwindow'],
              ['afk', 'afkstatus'],
            ].map(([watcher, type]) => {
              const id = `aw-watcher-${watcher}_demo-device`;
              return [
                id,
                {
                  id,
                  type,
                  client: `aw-watcher-${watcher}`,
                  hostname: 'demo-device',
                  created: '2026-11-01T00:00:00Z',
                },
              ];
            })
          );
        else if (pathname.includes('/events')) body = [];
        else if (pathname.includes('/query/')) {
          const { query, timeperiods } = request.postDataJSON();
          const code = query.join('\n');
          if (code.includes('"cat_events": cat_events') && !code.includes('"window":'))
            categoryQueries++;
          body = timeperiods.map(period => {
            const timestamp = period.split('/')[0];
            const day = new Date(timestamp).getUTCDate();
            const duration = (3 + (day % 6)) * 3600;
            const event = (duration, data) => ({ timestamp, duration, data });
            const cat_events = [
              event(duration * (0.25 + (day % 3) * 0.1), { $category: ['Work'] }),
              event(duration * 0.2, { $category: ['Media'] }),
              event(duration * 0.15, { $category: ['Social'] }),
            ];
            if (code.includes('"window":'))
              return {
                window: {
                  duration,
                  raw_duration: duration,
                  app_events: [event(duration, { app: 'Editor' })],
                  title_events: [],
                  cat_events,
                  active_events: [event(duration, { status: 'not-afk' })],
                },
                browser: { domains: [], urls: [], titles: [], duration: 0 },
                stopwatch: { stopwatch_events: [] },
              };
            if (code.includes('RETURN = history_events'))
              return [event(duration, { status: 'not-afk' })];
            if (code.includes('"cat_events": cat_events')) return { cat_events };
            if (code.includes('sum_durations')) return duration;
            throw new Error(`Unknown fixture query: ${code}`);
          });
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(body),
        });
      });
      await page.goto(`${baseURL}/#/activity/demo-device/day/2026-11-18/view/summary`, {
        waitUntil: 'networkidle',
      });
      const toggle = page.getByRole('checkbox', { name: 'Colour bars by category' });
      await toggle.waitFor();
      assert.equal(await toggle.isChecked(), false);
      assert.equal(categoryQueries, 0, 'opt-out must not query category history');
      const svg = page.locator('svg').filter({ has: page.locator('rect[date]') });
      const heights = await svg
        .locator('rect[date]')
        .evaluateAll(nodes => nodes.map(n => n.getAttribute('height')));
      await page.screenshot({ path: path.join(output, `before-${width}.png`) });
      await toggle.check({ force: true });
      await page.waitForFunction(() => document.querySelectorAll('.period-category').length >= 60);
      await page.waitForLoadState('networkidle');
      assert.ok(categoryQueries > 0);
      assert.deepEqual(
        await svg
          .locator('rect[date]')
          .evaluateAll(nodes => nodes.map(n => n.getAttribute('height'))),
        heights
      );
      assert.deepEqual(errors, []);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false
      );
      await page.screenshot({ path: path.join(output, `after-${width}.png`) });
      await toggle.uncheck({ force: true });
      assert.equal(await page.locator('.period-category').count(), 0);
      console.log(JSON.stringify({ width, categoryQueries, bars: heights.length, errors }));
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
