import { shallowMount } from '@vue/test-utils';

import ApiTokenPrompt from '~/components/ApiTokenPrompt.vue';
import {
  apiTokenPromptState,
  cancelApiTokenPrompt,
  requestApiToken,
  submitApiToken,
} from '~/util/apiTokenPrompt';

function mountPrompt() {
  return shallowMount(ApiTokenPrompt, { mocks: { $t: (key: string) => key } } as never);
}

describe('ApiTokenPrompt', () => {
  afterEach(() => cancelApiTokenPrompt());

  test('Esc and the close button dismiss the prompt like Cancel', async () => {
    const vm = mountPrompt().vm as unknown as { onHide(e: { trigger: string }): void };
    for (const trigger of ['esc', 'headerclose']) {
      const prompt401 = requestApiToken(false);
      vm.onHide({ trigger });
      await expect(prompt401).resolves.toBeNull();
    }
  });

  test('a prop-driven hide does not cancel a prompt re-opened after a wrong key', async () => {
    const vm = mountPrompt().vm as unknown as { onHide(e: { trigger: null }): void };
    const first = requestApiToken(false);
    submitApiToken('wrong-key');
    await expect(first).resolves.toBe('wrong-key');

    // The retry fails and re-opens the prompt before the old hide event arrives.
    const second = requestApiToken(true);
    vm.onHide({ trigger: null });

    expect(apiTokenPromptState.visible).toBe(true);
    expect(apiTokenPromptState.rejected).toBe(true);
    submitApiToken('right-key');
    await expect(second).resolves.toBe('right-key');
  });
});
