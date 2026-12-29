import { mount, shallowMount } from '@vue/test-utils';
import { createBootstrap } from 'bootstrap-vue-next';
import bootstrapComponents from '~/plugins/bootstrap';

import ApiTokenPrompt from '~/components/ApiTokenPrompt.vue';
import {
  apiTokenPromptState,
  cancelApiTokenPrompt,
  requestApiToken,
  submitApiToken,
} from '~/util/apiTokenPrompt';

function mountPrompt() {
  return shallowMount(ApiTokenPrompt, { global: { mocks: { $t: (key: string) => key } } } as never);
}

describe('ApiTokenPrompt', () => {
  afterEach(() => cancelApiTokenPrompt());

  test('Esc and the close button dismiss the prompt like Cancel', async () => {
    const vm = mountPrompt().vm as unknown as { onHide(e: { trigger: string }): void };
    for (const trigger of ['esc', 'close']) {
      const prompt401 = requestApiToken(false);
      vm.onHide({ trigger });
      await expect(prompt401).resolves.toBeNull();
    }
  });

  test('a prop-driven hide does not cancel a prompt re-opened after a wrong key', async () => {
    const vm = mountPrompt().vm as unknown as { onHide(e: { trigger: string }): void };
    const first = requestApiToken(false);
    submitApiToken('wrong-key');
    await expect(first).resolves.toBe('wrong-key');

    // The retry fails and re-opens the prompt before the old hide event arrives.
    const second = requestApiToken(true);
    vm.onHide({ trigger: '' });

    expect(apiTokenPromptState.visible).toBe(true);
    expect(apiTokenPromptState.rejected).toBe(true);
    submitApiToken('right-key');
    await expect(second).resolves.toBe('right-key');
  });

  test('a wrong key re-opens the real modal with the rejected message', async () => {
    // jsdom has no layout: without this the modal's focus trap finds nothing to focus.
    const clientRects = jest
      .spyOn(Element.prototype, 'getClientRects')
      .mockReturnValue([{}] as unknown as DOMRectList);
    const wrapper = mount(ApiTokenPrompt, {
      attachTo: document.body,
      global: {
        plugins: [createBootstrap(), bootstrapComponents],
        mocks: { $t: (key: string) => key },
        stubs: { transition: false },
      },
    } as never);
    // Let the modal's show/hide transitions and portal run.
    const settle = async () => {
      for (let i = 0; i < 5; i++) {
        await wrapper.vm.$nextTick();
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    };
    const modal = () => document.querySelector('#api-token-prompt') as HTMLElement | null;
    const modalEl = () => {
      const el = modal();
      if (!el) throw new Error('api-token-prompt modal not rendered');
      return el;
    };
    const shown = () => {
      const el = modal();
      return !!el && el.style.display !== 'none' && el.classList.contains('show');
    };
    const enter = async (key: string) => {
      const input = document.querySelector('#api-token-input') as HTMLInputElement;
      input.value = key;
      input.dispatchEvent(new Event('input'));
      await settle();
      const connect = Array.from(modalEl().querySelectorAll('button')).find(
        b => b.textContent?.trim() === 'apiToken.connect'
      ) as HTMLButtonElement;
      connect.click();
    };
    try {
      const first = requestApiToken(false);
      await settle();
      expect(shown()).toBe(true);
      expect(modalEl().textContent).not.toContain('apiToken.rejected');
      await enter('wrong-key');
      await expect(first).resolves.toBe('wrong-key');

      // The request with the wrong key fails and asks again before the
      // modal's hide from the first submit has run.
      const second = requestApiToken(true);
      await settle();
      expect(shown()).toBe(true);
      expect(modalEl().textContent).toContain('apiToken.rejected');
      expect(document.querySelector('#api-token-input')).not.toBeNull();
      await enter('right-key');
      await expect(second).resolves.toBe('right-key');
      await settle();
      expect(shown()).toBe(false);
    } finally {
      wrapper.unmount();
      clientRects.mockRestore();
    }
  });
});
