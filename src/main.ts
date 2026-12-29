import 'core-js/stable';
import 'regenerator-runtime/runtime';

import { createApp, defineAsyncComponent } from 'vue';

// Load the Bootstrap CSS
import { createBootstrap } from 'bootstrap-vue-next';
import bootstrapComponents from './plugins/bootstrap';
import './style/bootstrap.scss';
import 'bootstrap-vue-next/dist/bootstrap-vue-next.css';

// Load the Varela Round font
import 'typeface-varela-round';

// Load the main style
import './style/style.scss';

// Template helper functions (formerly global Vue filters)
import * as filters from './util/filters';

// Internationalization
import { i18n, initialLocaleReady } from './i18n';

// Sets up the routing and the base app (using vue-router)
import router from './route';

// Sets up the pinia store
import pinia from './stores';

// Font Awesome (replaces vue-awesome which was Vue 2 only)
import '@fortawesome/fontawesome-svg-core/styles.css';
import { config } from '@fortawesome/fontawesome-svg-core';
config.autoAddCss = false; // We import CSS above manually

// Create an instance of AWClient as this.$aw
// NOTE: needs to be created before the Vue app is created,
//       since stores rely on it having been run.
import {
  createClient,
  getClient,
  configureClient,
  getOneTimeCodeFromLocation,
  redeemOneTimeCode,
} from './util/awclient';
createClient();
// A launcher may open `/#code=...`; swap it for the API key before the first request.
const isOpenedWithOneTimeCode = getOneTimeCodeFromLocation(window.location) !== null;
const oneTimeCodeRedeemed = redeemOneTimeCode(getClient());

// Setup Vue app
import App from './App.vue';
import ApiTokenPrompt from './components/ApiTokenPrompt.vue';
import asyncErrorCapturedMixin from './mixins/asyncErrorCaptured';

const app = createApp(App);

// Register plugins
app.use(router);
// The router read the address before the code was taken out of it, and would open it as a page.
if (isOpenedWithOneTimeCode) router.replace('/');
// Its button groups are all called "Group", in English, unless told otherwise.
app.use(createBootstrap({ components: { BButtonGroup: { ariaLabel: '' } } }));
app.use(bootstrapComponents);
app.use(pinia);
app.use(i18n);

// Set global properties (replaces Vue.prototype.X = Y)
app.config.globalProperties.PRODUCTION = PRODUCTION;
app.config.globalProperties.COMMIT_HASH = COMMIT_HASH;
app.config.globalProperties.$isAndroid = process.env.VUE_APP_ON_ANDROID;
app.config.globalProperties.$aw = getClient();

// Template filters (Vue 3 removed `{{ value | filter }}`), exposed globally so
// templates can call them as functions, e.g. `{{ friendlytime(value) }}`.
Object.assign(app.config.globalProperties, filters);

// Register global mixin
app.mixin(asyncErrorCapturedMixin);

// Register global async components (replaces Vue.component with lazy imports)
app.component(
  'icon',
  defineAsyncComponent(() => import('./components/IconPlaceholder.vue'))
);
app.component(
  'error-boundary',
  defineAsyncComponent(() => import('./components/ErrorBoundary.vue'))
);
app.component(
  'input-timeinterval',
  defineAsyncComponent(() => import('./components/InputTimeInterval.vue'))
);
app.component(
  'aw-header',
  defineAsyncComponent(() => import('./components/Header.vue'))
);
app.component(
  'aw-footer',
  defineAsyncComponent(() => import('./components/Footer.vue'))
);
app.component(
  'aw-devonly',
  defineAsyncComponent(() => import('./components/DevOnly.vue'))
);
app.component(
  'aw-selectable-vis',
  defineAsyncComponent(() => import('./components/SelectableVisualization.vue'))
);
app.component(
  'aw-selectable-eventview',
  defineAsyncComponent(() => import('./components/SelectableEventView.vue'))
);
app.component(
  'notice-host',
  defineAsyncComponent(() => import('./components/NoticeHost.vue'))
);
app.component(
  'notice-bell',
  defineAsyncComponent(() => import('./components/NoticeBell.vue'))
);
app.component(
  'new-release-notification',
  defineAsyncComponent(() => import('./components/NewReleaseNotification.vue'))
);
app.component(
  'user-satisfaction-poll',
  defineAsyncComponent(() => import('./components/UserSatisfactionPoll.vue'))
);
app.component(
  'aw-uncategorized-notification',
  defineAsyncComponent(() => import('./components/UncategorizedNotification.vue'))
);
app.component(
  'aw-query-options',
  defineAsyncComponent(() => import('./components/QueryOptions.vue'))
);
app.component(
  'aw-select-categories',
  defineAsyncComponent(() => import('./components/SelectCategories.vue'))
);
app.component(
  'aw-select-categories-or-pattern',
  defineAsyncComponent(() => import('./components/SelectCategoriesOrPattern.vue'))
);

// Visualization components
app.component(
  'aw-summary',
  defineAsyncComponent(() => import('./visualizations/Summary.vue'))
);
app.component(
  'aw-periodusage',
  defineAsyncComponent(() => import('./visualizations/PeriodUsage.vue'))
);
app.component(
  'aw-eventlist',
  defineAsyncComponent(() => import('./visualizations/EventList.vue'))
);
app.component(
  'aw-sunburst-categories',
  defineAsyncComponent(() => import('./visualizations/SunburstCategories.vue'))
);
app.component(
  'aw-top-bucket-data',
  defineAsyncComponent(() => import('./visualizations/TopBucketData.vue'))
);
app.component(
  'aw-sunburst-clock',
  defineAsyncComponent(() => import('./visualizations/SunburstClock.vue'))
);
app.component(
  'aw-timeline-inspect',
  defineAsyncComponent(() => import('./visualizations/TimelineInspect.vue'))
);
app.component(
  'aw-timeline',
  defineAsyncComponent(() => import('./visualizations/TimelineSimple.vue'))
);
app.component(
  'vis-timeline',
  defineAsyncComponent(() => import('./visualizations/VisTimeline.vue'))
);
app.component(
  'aw-categorytree',
  defineAsyncComponent(() => import('./visualizations/CategoryTree.vue'))
);
app.component(
  'aw-timeline-barchart',
  defineAsyncComponent(() => import('./visualizations/TimelineBarChart.vue'))
);
app.component(
  'aw-calendar',
  defineAsyncComponent(() => import('./visualizations/Calendar.vue'))
);
app.component(
  'aw-custom-vis',
  defineAsyncComponent(() => import('./visualizations/CustomVisualization.vue'))
);
app.component(
  'aw-score',
  defineAsyncComponent(() => import('./visualizations/Score.vue'))
);

// Mount once the initial locale's messages are loaded, so the first render is translated.
Promise.all([initialLocaleReady, oneTimeCodeRedeemed]).then(() => {
  app.mount('#app');

  // The API key prompt lives outside App: App waits on the settings request before
  // rendering, and that request is the first one to fail with 401.
  const apiTokenPromptEl = document.createElement('div');
  document.body.appendChild(apiTokenPromptEl);
  createApp(ApiTokenPrompt)
    .use(createBootstrap())
    .use(bootstrapComponents)
    .use(i18n)
    .mount(apiTokenPromptEl);

  // Must be run after vue init since it relies on the settings store
  configureClient();
});
