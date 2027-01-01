<template lang="pug">
div#wrapper(v-if="loaded")
  aw-header

  div.aw-content(:class="{'container': !fullContainer, 'container-fluid': fullContainer}" :style="contentStyle").px-0.px-md-2
    div.aw-container.my-sm-3.mb-3.p-3
      error-boundary
        router-view

  notice-host
    user-satisfaction-poll
    new-release-notification(v-if="isNewReleaseCheckEnabled")
    aw-uncategorized-notification(v-if="activityPeriod" v-bind="activityPeriod")

  aw-footer

//- Cancelling the API key prompt leaves the settings request unauthorized, so
//- the app cannot load. Say so and offer the prompt again instead of a blank page.
div.container.my-5.text-center(v-else-if="authRequired")
  h4 {{ $t('apiToken.title') }}
  p {{ $t('apiToken.cancelled') }}
  b-button(variant="primary" @click="loadApp") {{ $t('apiToken.enterKey') }}

div.container.my-5.text-center(v-else-if="loadFailed" role="alert")
  h4 {{ $t('startError.title') }}
  p {{ $t('startError.help') }}
  b-button(variant="primary" @click="loadApp") {{ $t('common.retry') }}
</template>

<script lang="ts">
import { useSettingsStore } from '~/stores/settings';
import { useServerStore } from '~/stores/server';
import { useNoticesStore } from '~/stores/notices';
import { darkThemeHref, detectPreferredTheme } from '~/util/theme';
// if vite is used, you can import css file as module
//import darkCssUrl from '../static/dark.css?url';
//import darkCssContent from '../static/dark.css?inline';

// Keep the load promise outside `methods`: the global async-method mixin
// swallows rejections before Vue's lifecycle/event error handler can see them.
async function loadApp(vm) {
  vm.authRequired = false;
  vm.loadFailed = false;
  // Get Theme From LocalStorage
  const settingsStore = useSettingsStore();
  try {
    await settingsStore.ensureLoaded();
  } catch (error) {
    // A 401 that reaches here means the API key prompt was cancelled.
    if (error?.response?.status === 401) {
      vm.authRequired = true;
      return;
    }
    vm.loadFailed = true;
    throw error;
  }
  vm.applyTheme(settingsStore.theme);
  // Server info also runs the query-capability probe, and the views query
  // the server as soon as they mount — so fetch it before rendering them.
  const serverStore = useServerStore();
  await serverStore.getInfo();
  // The start page was picked from this browser's copy of the setting, which is
  // missing or old if the page was chosen elsewhere. Nothing is drawn yet.
  // The first page is loaded separately, so the router may still be on its way there.
  await new Promise<void>(resolve => {
    vm.$router.onReady(
      () => resolve(),
      () => resolve()
    );
  });
  const { landingpage } = settingsStore;
  if (vm.$route.redirectedFrom === '/' && landingpage && landingpage !== vm.$route.fullPath) {
    // A rejected navigation (e.g. a duplicate) keeps the page that is already open.
    await vm.$router.replace(landingpage).catch(() => undefined);
  }
  vm.loaded = true;
}

export default {
  data: function () {
    return {
      activityViews: [],
      isNewReleaseCheckEnabled: !process.env.VUE_APP_ON_ANDROID,
      loaded: false,
      authRequired: false,
      loadFailed: false,
      loadApp: () => loadApp(this),
    };
  },

  computed: {
    // Set while an Activity view is open: the uncategorized notice is about that view.
    activityPeriod() {
      return useNoticesStore().activityPeriod;
    },
    fullContainer() {
      return this.$route.meta.fullContainer;
    },
    contentStyle() {
      const width = useSettingsStore().contentWidth;
      // A max-width plus 100% width cannot grow beyond the viewport. Keep
      // Bootstrap's route-specific breakpoints untouched in automatic mode.
      return width === 0 ? {} : { maxWidth: `${width}px`, width: '100%' };
    },
  },

  created() {
    const root = document.documentElement;
    const previousSize = root.style.getPropertyValue('font-size');
    const previousPriority = root.style.getPropertyPriority('font-size');
    const stop = this.$watch(
      () => useSettingsStore().textSize,
      value => root.style.setProperty('font-size', `${value}%`),
      { immediate: true }
    );
    this.$once('hook:beforeDestroy', () => {
      stop();
      if (previousSize) root.style.setProperty('font-size', previousSize, previousPriority);
      else root.style.removeProperty('font-size');
    });
    // Returning the promise lets Vue route a non-auth load failure to its error handler.
    return this.loadApp();
  },

  methods: {
    applyTheme(theme: string) {
      const detectedTheme = theme === 'auto' ? detectPreferredTheme() : theme;

      // Apply the dark theme if detected
      if (detectedTheme === 'dark') {
        const method: 'link' | 'style' = 'link';

        if (method === 'link') {
          // Method 1: Create <link> Element
          // Create Dark Theme Element
          const themeLink = document.createElement('link');
          // Relative to the page's folder, so a reverse proxy under a path
          // serves it too.
          themeLink.href = darkThemeHref(); // darkCssUrl
          themeLink.rel = 'stylesheet';
          // Append Dark Theme Element
          document.querySelector('head').appendChild(themeLink);
        } else {
          // Not supported for Webpack due to not supporting ?inline import in a cross-compatible way (afaik)
          // Method 2: Create <style> Element
          //const style = document.createElement('style');
          //style.innerHTML = darkCssContent;
          //theme === 'dark' ? document.querySelector('head').appendChild(style) : '';
        }
      }
    },
  },
};
</script>
