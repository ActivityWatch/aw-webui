// Registers all bootstrap-vue-next components (BButton → `b-button`) and
// directives (vBTooltip → `v-b-tooltip`) globally, like Vue.use(BootstrapVue)
// did with bootstrap-vue. createBootstrap() only installs the plugins (modal
// and toast controllers etc.), not the components.
import { type App, type Component, type FunctionalComponent, h } from 'vue';
import { RouterLink } from 'vue-router';
import { omit } from 'lodash';
import * as components from 'bootstrap-vue-next/components';
import * as directives from 'bootstrap-vue-next/directives';

// Buttons and menu items with `to` hand the router link an address of their own,
// without the `#` of our routes, and it wins. Opened in a new tab, that address
// is a page the server doesn't have.
const HashRouterLink: FunctionalComponent = (_props, { attrs, slots }) =>
  h(RouterLink, omit(attrs, 'href') as any, slots);
HashRouterLink.inheritAttrs = false;

export default {
  install(app: App) {
    // Needs the router installed first. The API key prompt has none.
    if (app.component('RouterLink')) app.component('RouterLink', HashRouterLink);
    for (const [name, component] of Object.entries(components)) {
      if (name.startsWith('B')) app.component(name, component as Component);
    }
    for (const [name, directive] of Object.entries(directives)) {
      // vBTooltip → BTooltip, which Vue resolves for `v-b-tooltip`
      app.directive(name.slice(1), directive);
    }
  },
};
