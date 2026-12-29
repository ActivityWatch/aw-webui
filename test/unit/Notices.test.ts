import { reactive } from 'vue';
import { mount } from '@vue/test-utils';
import { createBootstrap } from 'bootstrap-vue-next';
import bootstrapComponents from '~/plugins/bootstrap';
import { createPinia, setActivePinia } from 'pinia';
import NoticeBell from '~/components/NoticeBell.vue';
import NoticeHost from '~/components/NoticeHost.vue';
import { useNoticesStore } from '~/stores/notices';
import { createClient, getClient } from '~/util/awclient';

const globalOptions = (stubs = {}) => ({
  plugins: [createBootstrap(), bootstrapComponents],
  mocks: { $t: (key: string) => key },
  stubs: { icon: true, teleport: true, ...stubs },
});

describe('notices store', () => {
  beforeEach(() => setActivePinia(createPinia()));

  test('publishing marks a notice unseen once', () => {
    const notices = useNoticesStore();
    notices.publish('release');
    notices.publish('release');
    expect(notices.count).toBe(1);
    expect(notices.hasUnseen).toBe(true);
  });

  test('a notice arriving while the host is open is already seen', () => {
    const notices = useNoticesStore();
    notices.open();
    notices.publish('release');
    notices.close();
    expect(notices.ids).toEqual(['release']);
    expect(notices.hasUnseen).toBe(false);

    notices.publish('poll');
    expect(notices.hasUnseen).toBe(true);
  });

  test('withdrawing removes the notice and its unseen mark', () => {
    const notices = useNoticesStore();
    notices.publish('release');
    notices.withdraw('release');
    expect(notices.count).toBe(0);
    expect(notices.hasUnseen).toBe(false);
  });

  test('a notice already seen in this page load does not light the dot again', () => {
    const notices = useNoticesStore();
    notices.publish('uncategorized');
    notices.withdraw('uncategorized'); // went away before anyone looked
    notices.publish('uncategorized');
    expect(notices.hasUnseen).toBe(true);

    notices.open();
    notices.markAllSeen(); // the host does this when it shows
    notices.close();
    notices.withdraw('uncategorized'); // the next day has little uncategorized time
    notices.publish('uncategorized'); // the day after has a lot again
    expect(notices.ids).toEqual(['uncategorized']);
    expect(notices.hasUnseen).toBe(false);
  });

  test('markAllSeen keeps the notice but clears the dot', () => {
    const notices = useNoticesStore();
    notices.publish('release');
    notices.markAllSeen();
    expect(notices.count).toBe(1);
    expect(notices.hasUnseen).toBe(false);
  });
});

describe('NoticeBell', () => {
  beforeEach(() => setActivePinia(createPinia()));

  function mountBell() {
    return mount(NoticeBell, { global: globalOptions() });
  }

  test('shows no dot while nothing is waiting', () => {
    expect(mountBell().find('[data-testid="notice-bell-dot"]').exists()).toBe(false);
  });

  test('shows a dot for an unseen notice and opens the host on click', async () => {
    const wrapper = mountBell();
    const notices = useNoticesStore();
    notices.publish('release');
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="notice-bell-dot"]').exists()).toBe(true);
    await wrapper.find('[data-testid="notice-bell"]').trigger('click');
    expect(notices.isOpen).toBe(true);
  });
});

describe('NoticeHost', () => {
  beforeEach(() => setActivePinia(createPinia()));

  function mountHost() {
    return mount(NoticeHost, {
      slots: { default: '<div data-testid="slotted">notice body</div>' },
      attachTo: document.body,
      global: globalOptions(),
    });
  }

  test('keeps slotted notices mounted but the modal closed until the bell opens it', async () => {
    const wrapper = mountHost();
    await wrapper.vm.$nextTick();
    // Slotted notice components must stay mounted so they can run their own checks.
    expect(wrapper.find('[data-testid="slotted"]').exists()).toBe(true);
    expect(useNoticesStore().isOpen).toBe(false);
    expect(wrapper.find('.modal').isVisible()).toBe(false);
    wrapper.unmount();
  });

  test('opening the host clears the unseen dot', async () => {
    const wrapper = mountHost();
    const notices = useNoticesStore();
    notices.publish('release');
    notices.open();
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(notices.hasUnseen).toBe(false);
    expect(notices.count).toBe(1);
    wrapper.unmount();
  });

  test('closes when the user goes to another page, not when only the query changes', async () => {
    const $route = reactive({ path: '/activity/laptop/day', query: {} });
    const wrapper = mount(NoticeHost, {
      global: { ...globalOptions(), mocks: { ...globalOptions().mocks, $route } },
    });
    const notices = useNoticesStore();
    notices.open();
    $route.query = { category: 'Work' };
    await wrapper.vm.$nextTick();
    expect(notices.isOpen).toBe(true);

    $route.path = '/settings/general';
    await wrapper.vm.$nextTick();
    expect(notices.isOpen).toBe(false);
    wrapper.unmount();
  });

  test('says so when there is nothing to show', async () => {
    const wrapper = mountHost();
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="notice-empty"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

describe('release notice in the host', () => {
  beforeEach(() => setActivePinia(createPinia()));

  test('publishes while visible, stays while the follow-up shows, withdraws when both are dismissed', async () => {
    createClient();
    const NewReleaseNotification = (await import('~/components/NewReleaseNotification.vue'))
      .default;
    // This test drives visibility directly; release discovery is covered below.
    // Do not let the mounted network/settings workflow race those transitions.
    const wrapper = mount({ ...NewReleaseNotification, mounted: jest.fn() }, {
      global: globalOptions({ 'router-link': true }),
    } as any);
    const notices = useNoticesStore();
    const vm: any = wrapper.vm;
    vm.isVisible = true;
    await wrapper.vm.$nextTick();
    expect(notices.ids).toEqual(['release']);

    vm.isVisible = false;
    vm.isFollowUpVisible = true;
    await wrapper.vm.$nextTick();
    expect(notices.ids).toEqual(['release']);

    notices.open();
    await wrapper.find('router-link-stub').trigger('click');
    expect(vm.isFollowUpVisible).toBe(false);
    expect(notices.isOpen).toBe(false);
    await wrapper.vm.$nextTick();
    expect(notices.ids).toEqual([]);
    wrapper.unmount();
  });
});

describe('release notice persistence', () => {
  beforeEach(() => setActivePinia(createPinia()));

  async function mountRelease(currentVersion: string | null, data: Record<string, any>) {
    let client;
    try {
      client = getClient();
    } catch {
      client = createClient();
    }
    const info = jest.spyOn(client, 'getInfo');
    if (currentVersion === null) info.mockRejectedValue(new Error('server unavailable'));
    else info.mockResolvedValue({ version: currentVersion } as any);
    const { useSettingsStore } = await import('~/stores/settings');
    const settings = useSettingsStore();
    jest.spyOn(settings, 'ensureLoaded').mockResolvedValue(undefined as any);
    const update = jest.spyOn(settings, 'update').mockImplementation(async (s: any) => {
      settings.$patch(s);
    });
    settings.$patch({ newReleaseCheckData: data, _storedKeys: ['newReleaseCheckData'] } as any);
    const NewReleaseNotification = (await import('~/components/NewReleaseNotification.vue'))
      .default;
    const wrapper = mount(NewReleaseNotification, {
      global: globalOptions({ 'router-link': true }),
    } as any);
    await new Promise(resolve => setTimeout(resolve, 20));
    return { wrapper, update, settings };
  }

  const future = '2999-01-01T00:00:00Z';

  test('an update not yet opened from the bell is restored after a reload, inside the backoff', async () => {
    const { wrapper, update } = await mountRelease('v0.1.0', {
      isEnabled: true,
      nextCheckTime: future,
      howOftenToCheck: 86400,
      timesChecked: 1,
      pendingVersion: '9.9.9',
    });
    expect(useNoticesStore().ids).toEqual(['release']);
    expect(update).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  test('opening the host consumes the pending marker, so the next reload stays quiet', async () => {
    const { wrapper, settings } = await mountRelease('v0.1.0', {
      isEnabled: true,
      nextCheckTime: future,
      howOftenToCheck: 86400,
      timesChecked: 1,
      pendingVersion: '9.9.9',
    });
    useNoticesStore().open();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(settings.newReleaseCheckData.pendingVersion).toBeNull();
    expect(useNoticesStore().ids).toEqual(['release']); // still readable in this session
    wrapper.unmount();
  });

  test('an unknown current version preserves the unread marker until a later reload', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { wrapper, settings, update } = await mountRelease(null, {
      isEnabled: true,
      nextCheckTime: future,
      howOftenToCheck: 86400,
      timesChecked: 1,
      pendingVersion: '9.9.9',
    });
    expect(settings.newReleaseCheckData.pendingVersion).toBe('9.9.9');
    expect(update).not.toHaveBeenCalled();
    expect(useNoticesStore().ids).toEqual([]);
    wrapper.unmount();
    error.mockRestore();
  });

  test('a release restored into an already-open host is consumed too', async () => {
    useNoticesStore().open();
    const { wrapper, settings } = await mountRelease('v0.1.0', {
      isEnabled: true,
      nextCheckTime: future,
      howOftenToCheck: 86400,
      timesChecked: 1,
      pendingVersion: '9.9.9',
    });
    expect(settings.newReleaseCheckData.pendingVersion).toBeNull();
    expect(useNoticesStore().hasUnseen).toBe(false);
    expect(useNoticesStore().ids).toEqual(['release']);
    wrapper.unmount();
  });

  test('reading an overdue notice starts a full backoff from viewing, not discovery', async () => {
    const { wrapper, settings } = await mountRelease('v0.1.0', {
      isEnabled: true,
      nextCheckTime: '2000-01-01T00:00:00Z',
      howOftenToCheck: 86400,
      timesChecked: 1,
      pendingVersion: '9.9.9',
    });
    const openedAt = Date.now();
    useNoticesStore().open();
    await new Promise(resolve => setTimeout(resolve, 20));
    const deadline = new Date(settings.newReleaseCheckData.nextCheckTime).getTime();
    expect(deadline).toBeGreaterThanOrEqual(openedAt + 86400 * 1000);
    expect(deadline).toBeLessThanOrEqual(Date.now() + 86400 * 1000);
    expect(settings.newReleaseCheckData.pendingVersion).toBeNull();
    wrapper.unmount();
  });

  test('disable is visibly unavailable during the background save, then works', async () => {
    const { wrapper, settings, update } = await mountRelease('v0.1.0', {
      isEnabled: true,
      nextCheckTime: future,
      howOftenToCheck: 86400,
      timesChecked: 1,
      pendingVersion: '9.9.9',
    });
    let finishSave!: () => void;
    update.mockImplementationOnce(async (s: any) => {
      await new Promise<void>(resolve => {
        finishSave = resolve;
      });
      settings.$patch(s);
    });
    useNoticesStore().open();
    await wrapper.vm.$nextTick();
    const disable = wrapper.find('[data-testid="disable-release-check"]');
    expect(disable.exists()).toBe(true);
    expect(disable.attributes('disabled')).toBeDefined();
    await disable.trigger('click');
    expect(update).toHaveBeenCalledTimes(1);
    finishSave();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(disable.attributes('disabled')).toBeUndefined();
    await disable.trigger('click');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(settings.newReleaseCheckData.isEnabled).toBe(false);
    expect(wrapper.text()).toContain('ui.release.disabled');
    wrapper.unmount();
  });

  test('a pending update the user has since installed is dropped, not shown', async () => {
    const { wrapper, settings } = await mountRelease('v9.9.9', {
      isEnabled: true,
      nextCheckTime: future,
      howOftenToCheck: 86400,
      timesChecked: 1,
      pendingVersion: '9.9.9',
    });
    expect(useNoticesStore().ids).toEqual([]);
    expect(settings.newReleaseCheckData.pendingVersion).toBeNull();
    wrapper.unmount();
  });
});

describe('poll in the host', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  async function mountPoll() {
    const UserSatisfactionPoll = (await import('~/components/UserSatisfactionPoll.vue')).default;
    // Drive visibility directly; the settings/backoff workflow is covered in notificationPersistence.
    const wrapper = mount({ ...UserSatisfactionPoll, mounted: jest.fn() }, {
      global: globalOptions(),
    } as any);
    const vm: any = wrapper.vm;
    vm.saveData = jest.fn().mockResolvedValue(true);
    return { wrapper, vm, notices: useNoticesStore() };
  }

  test('waits behind the bell, then opens on its own once after the dwell time', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    expect(notices.ids).toEqual(['poll']);
    expect(notices.hasUnseen).toBe(true);
    expect(notices.isOpen).toBe(false);

    jest.advanceTimersByTime(7999);
    expect(notices.isOpen).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(notices.isOpen).toBe(true);

    // The user closes it; it does not reopen by itself.
    notices.close();
    jest.advanceTimersByTime(60000);
    expect(notices.isOpen).toBe(false);
    wrapper.unmount();
  });

  test('counts a show once, when the host displays the poll', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    expect(vm.saveData).not.toHaveBeenCalled();
    jest.advanceTimersByTime(8000);
    await wrapper.vm.$nextTick();
    expect(vm.saveData).toHaveBeenCalledTimes(1);
    expect(vm.saveData).toHaveBeenCalledWith(expect.objectContaining({ timesPollIsShown: 1 }));
    notices.close();
    await wrapper.vm.$nextTick();
    notices.open();
    await wrapper.vm.$nextTick();
    expect(vm.saveData).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  test('does not open on its own when the display cannot be saved', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    vm.saveData = jest.fn().mockResolvedValue(false);
    const openHost = jest.spyOn(notices, 'open');
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    await jest.advanceTimersByTimeAsync(8000);
    expect(vm.saveData).toHaveBeenCalledTimes(1);
    expect(openHost).not.toHaveBeenCalled();
    expect(notices.ids).toEqual([]);
    wrapper.unmount();
  });

  test('does not reopen a host the user closed while the display was being saved', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    let finishSave: (saved: boolean) => void;
    vm.saveData = jest.fn(() => new Promise(resolve => (finishSave = resolve)));
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    await jest.advanceTimersByTimeAsync(8000);
    notices.open();
    await wrapper.vm.$nextTick();
    notices.close();
    finishSave(true);
    await jest.advanceTimersByTimeAsync(0);
    expect(notices.isOpen).toBe(false);
    expect(vm.saveData).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  test('does not open the host when the poll is gone before the display is saved', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    let finishSave: (saved: boolean) => void;
    vm.saveData = jest.fn(() => new Promise(resolve => (finishSave = resolve)));
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    await jest.advanceTimersByTimeAsync(8000);
    expect(vm.saveData).toHaveBeenCalledTimes(1);
    wrapper.unmount();
    finishSave(true);
    await jest.advanceTimersByTimeAsync(0);
    expect(notices.isOpen).toBe(false);
  });

  test('a poll that becomes eligible in the open host is counted at once', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    notices.open();
    await wrapper.vm.$nextTick();
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    expect(vm.saveData).toHaveBeenCalledWith(expect.objectContaining({ timesPollIsShown: 1 }));
    wrapper.unmount();
  });

  test('does not auto-open if the user already opened the host from the bell', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    notices.open();
    await wrapper.vm.$nextTick();
    notices.close();
    jest.advanceTimersByTime(60000);
    expect(notices.isOpen).toBe(false);
    wrapper.unmount();
  });

  test('opening and closing the host before the poll is eligible does not schedule a reopen', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    notices.open();
    await wrapper.vm.$nextTick();
    vm.isPollVisible = true; // eligibility lands while the host is already open
    await wrapper.vm.$nextTick();
    notices.close();
    await wrapper.vm.$nextTick();
    jest.advanceTimersByTime(60000);
    expect(notices.isOpen).toBe(false);
    wrapper.unmount();
  });

  test('a host opened and closed before the poll is eligible is not reopened later', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    notices.open();
    await wrapper.vm.$nextTick();
    notices.close();
    await wrapper.vm.$nextTick();
    vm.isPollVisible = true; // eligibility lands after the user dismissed the host
    await wrapper.vm.$nextTick();
    jest.advanceTimersByTime(60000);
    expect(notices.isOpen).toBe(false);
    expect(notices.ids).toEqual(['poll']);
    wrapper.unmount();
  });

  test.each([false, true])(
    'an answer saved after a delay shows its follow-up unless the host closed (%s)',
    async closeWhileSaving => {
      const { wrapper, vm, notices } = await mountPoll();
      vm.isPollVisible = true;
      await wrapper.vm.$nextTick();
      notices.open();
      await wrapper.vm.$nextTick();
      // Settle the display save before delaying the answer's real persistence path.
      await Promise.resolve();
      expect(vm.saveData).toHaveBeenCalledTimes(1);
      const UserSatisfactionPoll = (await import('~/components/UserSatisfactionPoll.vue')).default;
      const { useSettingsStore } = await import('~/stores/settings');
      const settings = useSettingsStore();
      let finishSave!: () => void;
      const update = jest.spyOn(settings, 'update').mockImplementationOnce(async data => {
        await new Promise<void>(resolve => {
          finishSave = resolve;
        });
        settings.$patch(data);
      });
      vm.saveData = UserSatisfactionPoll.methods.saveData.bind(vm);
      const answered = vm.choose(true);
      await wrapper.vm.$nextTick();
      expect(vm.isSaving).toBe(true);
      expect(wrapper.find('[data-testid="poll-positive"]').attributes('disabled')).toBeDefined();
      if (closeWhileSaving) {
        notices.close();
        await wrapper.vm.$nextTick();
      }
      finishSave();
      await answered;
      await wrapper.vm.$nextTick();
      expect(update).toHaveBeenCalledTimes(1);
      expect(settings.userSatisfactionPollData.isEnabled).toBe(false);
      expect(vm.isSaving).toBe(false);
      expect(vm.isPosFollowUpVisible).toBe(!closeWhileSaving);
      expect(notices.ids).toEqual(closeWhileSaving ? [] : ['poll']);
      update.mockRestore();
      wrapper.unmount();
    }
  );

  test('the answer only routes: positive goes to the attributed support page', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    notices.open();
    await wrapper.find('[data-testid="poll-positive"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(vm.saveData).toHaveBeenCalledWith(expect.objectContaining({ isEnabled: false }));
    expect(wrapper.find('[data-testid="poll-ask"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="poll-support"]').attributes('href')).toBe(
      'https://activitywatch.net/go/?src=inapp-poll'
    );
    expect(notices.ids).toEqual(['poll']);

    // Seen once the host closes: the follow-up is not listed again.
    notices.open();
    await wrapper.vm.$nextTick();
    notices.close();
    await wrapper.vm.$nextTick();
    await wrapper.vm.$nextTick();
    expect(notices.ids).toEqual([]);
    wrapper.unmount();
  });

  test('negative goes to the attributed feedback form', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    notices.open();
    await wrapper.find('[data-testid="poll-negative"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="poll-feedback"]').attributes('href')).toBe(
      'https://activitywatch.net/go/?src=inapp-survey&to=survey'
    );
    wrapper.unmount();
  });

  test('uses the host Close for deferral, with only a secondary permanent opt-out', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="poll-not-now"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="poll-dont-ask"]').classes()).toContain('btn-link');
    notices.open();
    await wrapper.vm.$nextTick();
    notices.close();
    await wrapper.vm.$nextTick();
    // Closing records nothing beyond the display itself.
    expect(vm.saveData).not.toHaveBeenCalledWith(expect.objectContaining({ isEnabled: false }));
    // Closing is temporary: the prompt remains accessible from the bell this load.
    expect(notices.ids).toEqual(['poll']);
    wrapper.unmount();
  });

  test('shows all ways to help without disclosure, with funding and word of mouth before reviews', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    notices.open();
    await wrapper.find('[data-testid="poll-positive"]').trigger('click');
    await wrapper.vm.$nextTick();
    const step = wrapper.find('[data-testid="poll-positive-step"]');
    expect(step.find('details').exists()).toBe(false);
    const items = step.findAll('li');
    expect(items.at(0).find('[data-testid="poll-support"]').exists()).toBe(true);
    expect(items.at(1).text()).toContain('ui.userPoll.tellFriends');
    expect(items.at(items.length - 1).text()).toContain('AlternativeTo');
    expect(step.text()).toContain('Discord');
    expect(step.text()).toContain('newsletter');
    wrapper.unmount();
  });

  test('does not ask people who already support ActivityWatch for support', async () => {
    const { wrapper, vm, notices } = await mountPoll();
    const { useSettingsStore } = await import('~/stores/settings');
    useSettingsStore().$patch({ supporter: true });
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    notices.open();
    await wrapper.find('[data-testid="poll-positive"]').trigger('click');
    await wrapper.vm.$nextTick();
    const step = wrapper.find('[data-testid="poll-positive-step"]');
    expect(step.find('[data-testid="poll-support"]').exists()).toBe(false);
    expect(step.text()).toContain('ui.userPoll.tellFriends');
    wrapper.unmount();
  });

  test.each([false, true])(
    'opting out closes the host only when no other notice remains (%s)',
    async otherNotice => {
      const { wrapper, vm, notices } = await mountPoll();
      vm.isPollVisible = true;
      await wrapper.vm.$nextTick();
      if (otherNotice) notices.publish('release');
      notices.open();
      await wrapper.vm.$nextTick();
      await wrapper.find('[data-testid="poll-dont-ask"]').trigger('click');
      await wrapper.vm.$nextTick();
      expect(notices.ids).toEqual(otherNotice ? ['release'] : []);
      expect(notices.isOpen).toBe(otherNotice);
      wrapper.unmount();
    }
  );

  test('"Don\'t ask again" disables the poll', async () => {
    const { wrapper, vm } = await mountPoll();
    vm.isPollVisible = true;
    await wrapper.vm.$nextTick();
    await wrapper.find('[data-testid="poll-dont-ask"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(vm.saveData).toHaveBeenCalledWith(expect.objectContaining({ isEnabled: false }));
    expect(vm.isPollVisible).toBe(false);
    wrapper.unmount();
  });
});
