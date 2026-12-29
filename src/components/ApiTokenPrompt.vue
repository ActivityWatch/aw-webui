<template lang="pug">
b-modal#api-token-prompt(
  :model-value="state.visible"
  :title="$t('apiToken.title')"
  no-close-on-backdrop
  @shown="$refs.token.focus()"
  @hide="onHide"
)
  b-form(@submit.prevent="submit")
    p {{ $t('apiToken.help') }}
    b-alert(v-if="state.rejected" variant="danger" :model-value="true") {{ $t('apiToken.rejected') }}
    b-form-group.form-group(:label="$t('apiToken.label')" label-for="api-token-input")
      b-form-input#api-token-input(
        ref="token"
        v-model="token"
        type="password"
        autocomplete="off"
        required
      )
    small.text-muted {{ $t('apiToken.storageNote') }}
  template(#footer)
    b-button(variant="secondary" @click="cancel") {{ $t('common.cancel') }}
    b-button(variant="primary" :disabled="!token.trim()" @click="submit") {{ $t('apiToken.connect') }}
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { apiTokenPromptState, cancelApiTokenPrompt, submitApiToken } from '~/util/apiTokenPrompt';

export default defineComponent({
  name: 'aw-api-token-prompt',
  data() {
    return { state: apiTokenPromptState, token: '' };
  },
  methods: {
    submit() {
      const token = this.token;
      this.token = '';
      submitApiToken(token);
    },
    cancel() {
      this.token = '';
      cancelApiTokenPrompt();
    },
    onHide(event: { trigger: string | null }) {
      // Esc and the header close button dismiss the prompt like Cancel. A hide
      // driven by the `state` (empty trigger) must not: after a wrong key
      // the retry re-opens the prompt before this event fires, and cancelling
      // here would dismiss the new prompt instead of the old one.
      if (event.trigger === 'esc' || event.trigger === 'close') this.cancel();
    },
  },
});
</script>
