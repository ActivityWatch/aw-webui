import { readFileSync } from 'fs';
import { join } from 'path';
import { createLocalVue, shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import moment from 'moment';
import NewReleaseNotification from '~/components/NewReleaseNotification.vue';
import UserSatisfactionPoll from '~/components/UserSatisfactionPoll.vue';
import { useSettingsStore } from '~/stores/settings';
import { useNoticesStore } from '~/stores/notices';

const mockGetSettings = jest.fn();
const mockPost = jest.fn();
const mockGetInfo = jest.fn();
const mockGetRelease = jest.fn();
jest.mock('~/util/awclient', () => ({
  getClient: () => ({
    get_settings: mockGetSettings,
    getInfo: mockGetInfo,
    req: { post: mockPost, defaults: { timeout: 0 } },
  }),
}));
jest.mock('axios', () => ({ get: (...args) => mockGetRelease(...args) }));

const NOW = Date.parse('2026-10-30T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const jsonCopy = value => JSON.parse(JSON.stringify(value));
const releaseData = (patch = {}) => ({
  isEnabled: true,
  nextCheckTime: moment(NOW - DAY).toISOString(),
  howOftenToCheck: DAY / 1000,
  timesChecked: 0,
  ...patch,
});
const pollData = (patch = {}) => ({
  isEnabled: true,
  nextPollTime: moment(NOW - DAY).toISOString(),
  timesPollIsShown: 0,
  ...patch,
});
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('notification settings persistence', () => {
  let server: Record<string, any>;
  let wrappers: any[];
  const mountNotification = component => {
    const localVue = createLocalVue();
    const wrapper: any = shallowMount(component, {
      localVue,
      mocks: { $t: key => key },
      stubs: ['b-alert', 'router-link'],
    });
    wrappers.push(wrapper);
    return wrapper;
  };
  const newSession = () => {
    setActivePinia(createPinia());
    return useSettingsStore();
  };

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    server = { theme: 'dark' };
    wrappers = [];
    localStorage.clear();
    newSession();
    mockGetSettings.mockReset().mockImplementation(async () => jsonCopy(server));
    mockPost.mockReset().mockImplementation(async (url, value) => {
      server[url.replace('/0/settings/', '')] = jsonCopy(value);
      return {};
    });
    mockGetInfo.mockReset().mockResolvedValue({ version: 'v1.0.0' });
    mockGetRelease.mockReset().mockResolvedValue({
      data: { tag_name: 'v2.0.0', published_at: moment(NOW - 8 * DAY).toISOString() },
    });
  });
  afterEach(() => {
    wrappers.forEach(wrapper => wrapper.destroy());
    jest.restoreAllMocks();
  });

  test.each([
    [NewReleaseNotification, 'newReleaseCheckData', 'nextCheckTime', DAY],
    [UserSatisfactionPoll, 'userSatisfactionPollData', 'nextPollTime', 7 * DAY],
  ])(
    'initial deadline survives a fresh-session remount (%s)',
    async (component, key, timeKey, wait) => {
      mountNotification(component);
      await flush();
      expect(server[key]).toBeDefined();
      const deadline = server[key][timeKey];
      expect(Date.parse(deadline)).toBe(NOW + Number(wait));
      jest.spyOn(Date, 'now').mockReturnValue(NOW + DAY / 2);
      newSession();
      mockPost.mockClear();
      mountNotification(component);
      await flush();
      expect(server[key][timeKey]).toBe(deadline);
      expect(mockPost).not.toHaveBeenCalled();
      expect(mockGetRelease).not.toHaveBeenCalled();
    }
  );

  test.each([
    [NewReleaseNotification, 'newReleaseCheckData', 'isVisible'],
    [UserSatisfactionPoll, 'userSatisfactionPollData', 'isPollVisible'],
  ])('failed initial deadline save can retry on remount (%s)', async (component, key, visible) => {
    let rejectDeadline = true;
    mockPost.mockImplementation(async (url, value) => {
      const setting = url.replace('/0/settings/', '');
      if (setting === key && rejectDeadline) {
        rejectDeadline = false;
        throw new Error('offline');
      }
      server[setting] = jsonCopy(value);
      return {};
    });
    const failed = mountNotification(component);
    await flush();
    expect(server[key]).toBeUndefined();
    expect(useSettingsStore()._storedKeys).not.toContain(key);
    expect(failed.vm[visible]).toBe(false);
    expect(mockGetRelease).not.toHaveBeenCalled();
    failed.destroy();
    newSession();
    const retried = mountNotification(component);
    await flush();
    expect(server[key]).toBeDefined();
    expect(useSettingsStore()._storedKeys).toContain(key);
    expect(retried.vm[visible]).toBe(false);
  });

  test.each([
    [NewReleaseNotification, 'isVisible'],
    [UserSatisfactionPoll, 'isPollVisible'],
  ])(
    'failed initial settings load does not write or show a notification (%s)',
    async (component, visible) => {
      mockGetSettings.mockRejectedValueOnce(new Error('offline'));
      const wrapper = mountNotification(component);
      await flush();
      expect(wrapper.vm[visible]).toBe(false);
      expect(mockPost).not.toHaveBeenCalled();
      expect(mockGetInfo).not.toHaveBeenCalled();
      expect(mockGetRelease).not.toHaveBeenCalled();
      expect(server).toEqual({ theme: 'dark' });
    }
  );

  test.each([3, 4])(
    'an enabled poll already shown %i times is disabled without another display',
    async count => {
      server.userSatisfactionPollData = pollData({ timesPollIsShown: count });
      const wrapper = mountNotification(UserSatisfactionPoll);
      await flush();
      expect(wrapper.vm.isPollVisible).toBe(false);
      expect(server.userSatisfactionPollData).toMatchObject({
        isEnabled: false,
        timesPollIsShown: count,
        nextPollTime: moment(NOW - DAY).toISOString(),
      });
    }
  );

  // ActivityWatch's own releases from December 2026, where each one restarted the wait.
  test.each([
    ['v0.13.2', '2027-01-01', true],
    ['v0.14.3', '2027-01-01', true],
    ['v0.14.3', '2026-12-23', false], // v0.14.4 is only 6 days old
    ['v0.14.5', '2027-01-01', false], // v0.14.6 is only 6 days old
    ['v0.14.5', '2027-01-03', true],
    ['v0.14.6', '2027-01-03', false],
  ])(
    'frequent releases do not hold back the update notice (%s on %s)',
    async (version, day, shown) => {
      const now = Date.parse(`${day}T12:00:00Z`);
      jest.spyOn(Date, 'now').mockReturnValue(now);
      const releases = [
        { tag_name: 'v0.14.6', published_at: '2026-12-26T22:25:41Z' },
        { tag_name: 'v0.14.5', published_at: '2026-12-21T20:51:51Z' },
        { tag_name: 'v0.14.4', published_at: '2026-12-17T19:21:40Z' },
        { tag_name: 'v0.14.4b2', published_at: '2026-12-10T21:49:09Z', prerelease: true },
        { tag_name: 'v0.14.4-research', published_at: '2026-12-10T19:21:41Z', prerelease: true },
        { tag_name: 'v0.14.3', published_at: '2026-11-15T18:37:58Z' },
      ].filter(release => Date.parse(release.published_at) <= now);
      mockGetInfo.mockResolvedValue({ version });
      mockGetRelease.mockImplementation(async url => ({
        data: url.endsWith('/latest') ? releases[0] : releases,
      }));
      server.newReleaseCheckData = releaseData();
      const wrapper = mountNotification(NewReleaseNotification);
      await flush();
      expect(wrapper.vm.isVisible).toBe(shown);
      // The notice links to the downloads page, so it names the version offered there.
      if (shown) expect(server.newReleaseCheckData.pendingVersion).toBe('0.14.6');
    }
  );

  test('the content security policy allows both release requests', async () => {
    mockGetRelease.mockImplementation(async url => ({
      data: url.endsWith('/latest')
        ? { tag_name: 'v2.0.0', published_at: moment(NOW - DAY).toISOString() }
        : [],
    }));
    server.newReleaseCheckData = releaseData();
    mountNotification(NewReleaseNotification);
    await flush();
    const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
    const allowed = html.match(/connect-src ([^;]*);/)[1].split(/\s+/);
    // The policy compares the path and ignores the query string.
    const requested = mockGetRelease.mock.calls.map(([url]) => url.split('?')[0]);
    expect(requested).toHaveLength(2);
    requested.forEach(url => expect(allowed).toContain(url));
  });

  test('a failed look at earlier releases shows nothing and retries the next day', async () => {
    mockGetRelease.mockImplementation(async url => {
      if (!url.endsWith('/latest')) throw new Error('offline');
      return { data: { tag_name: 'v2.0.0', published_at: moment(NOW - DAY).toISOString() } };
    });
    server.newReleaseCheckData = releaseData();
    const wrapper = mountNotification(NewReleaseNotification);
    await flush();
    expect(wrapper.vm.isVisible).toBe(false);
    expect(Date.parse(server.newReleaseCheckData.nextCheckTime)).toBe(NOW + DAY);
  });

  test('release disable persists and survives reload', async () => {
    server.newReleaseCheckData = releaseData();
    const wrapper = mountNotification(NewReleaseNotification);
    await flush();
    expect(wrapper.vm.isVisible).toBe(true);
    await wrapper.vm.disableCheck();
    expect(server.newReleaseCheckData.isEnabled).toBe(false);
    expect(wrapper.vm.isVisible).toBe(false);
    expect(wrapper.vm.isFollowUpVisible).toBe(true);
    const fresh = newSession();
    await fresh.load();
    expect(fresh.newReleaseCheckData.isEnabled).toBe(false);
    expect(server.theme).toBe('dark');
  });

  test('due release check persists the counter and long backoff', async () => {
    server.newReleaseCheckData = releaseData({ timesChecked: 4 });
    const wrapper = mountNotification(NewReleaseNotification);
    await flush();
    expect(wrapper.vm.isVisible).toBe(true);
    expect(server.newReleaseCheckData.timesChecked).toBe(5);
    expect(Date.parse(server.newReleaseCheckData.nextCheckTime)).toBe(NOW + 5 * DAY);
    expect(server.newReleaseCheckData.howOftenToCheck).toBe((5 * DAY) / 1000);
  });

  test.each([0, 1, 2])(
    'poll awaits loading and persists display %i with its backoff',
    async count => {
      server.userSatisfactionPollData = pollData({ timesPollIsShown: count });
      let finishLoad;
      mockGetSettings.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finishLoad = () => resolve(jsonCopy(server));
          })
      );
      const wrapper = mountNotification(UserSatisfactionPoll);
      await flush();
      expect(mockGetSettings).toHaveBeenCalledTimes(1);
      expect(wrapper.vm.isPollVisible).toBe(false);
      expect(mockPost).not.toHaveBeenCalled();
      finishLoad();
      await flush();
      expect(wrapper.vm.isPollVisible).toBe(true);
      // Offered behind the bell, not yet displayed: nothing is counted.
      expect(mockPost).not.toHaveBeenCalled();
      useNoticesStore().open();
      await flush();
      expect(server.userSatisfactionPollData).toMatchObject({
        timesPollIsShown: count + 1,
        isEnabled: count < 2,
      });
      expect(Date.parse(server.userSatisfactionPollData.nextPollTime)).toBe(NOW + 7 * DAY);
      newSession();
      const remounted = mountNotification(UserSatisfactionPoll);
      await flush();
      expect(remounted.vm.isPollVisible).toBe(false);
    }
  );

  test.each([false, true])(
    'a failed display save withdraws the poll and preserves another notice (%s)',
    async otherNotice => {
      server.userSatisfactionPollData = pollData();
      const wrapper = mountNotification(UserSatisfactionPoll);
      await flush();
      const notices = useNoticesStore();
      if (otherNotice) notices.publish('release');
      mockPost.mockRejectedValueOnce(new Error('read-only settings'));
      notices.open();
      await flush();
      expect(wrapper.vm.isPollVisible).toBe(false);
      expect(notices.ids).toEqual(otherNotice ? ['release'] : []);
      expect(notices.isOpen).toBe(otherNotice);
      expect(server.userSatisfactionPollData).toEqual(pollData());
      expect(useSettingsStore().userSatisfactionPollData.timesPollIsShown).toBe(0);
    }
  );

  test('a poll offered but never displayed does not use up a show', async () => {
    server.userSatisfactionPollData = pollData({ timesPollIsShown: 2 });
    const left = mountNotification(UserSatisfactionPoll);
    await flush();
    expect(left.vm.isPollVisible).toBe(true);
    left.destroy(); // page left before the dwell time, bell never opened
    newSession();
    const back = mountNotification(UserSatisfactionPoll);
    await flush();
    expect(back.vm.isPollVisible).toBe(true);
    expect(mockPost).not.toHaveBeenCalled();
    expect(server.userSatisfactionPollData).toMatchObject({ isEnabled: true, timesPollIsShown: 2 });
  });

  test.each([
    [NewReleaseNotification, 'newReleaseCheckData', 'isVisible'],
    [UserSatisfactionPoll, 'userSatisfactionPollData', 'isPollVisible'],
  ])(
    'stored disabled preference suppresses checks and writes (%s)',
    async (component, key, visible) => {
      server[key] =
        key === 'newReleaseCheckData'
          ? releaseData({ isEnabled: false })
          : pollData({ isEnabled: false });
      const wrapper = mountNotification(component);
      await flush();
      expect(wrapper.vm[visible]).toBe(false);
      expect(mockGetInfo).not.toHaveBeenCalled();
      expect(mockGetRelease).not.toHaveBeenCalled();
      expect(mockPost).not.toHaveBeenCalled();
    }
  );

  test.each([
    [NewReleaseNotification, 'newReleaseCheckData', 'disableCheck', 'isVisible'],
    [UserSatisfactionPoll, 'userSatisfactionPollData', 'dontShowAgain', 'isPollVisible'],
    [UserSatisfactionPoll, 'userSatisfactionPollData', 'choose', 'isPollVisible'],
  ])(
    'failed disable retains visible state and can retry (%s, %s, %s)',
    async (component, key, action, visible) => {
      server[key] = key === 'newReleaseCheckData' ? releaseData() : pollData();
      await useSettingsStore().load();
      const wrapper = mountNotification(component);
      await flush();
      expect(wrapper.vm[visible]).toBe(true);
      useNoticesStore().open();
      await flush();
      mockPost.mockRejectedValueOnce(new Error('offline'));
      // Components may report the failure locally or propagate it to their caller.
      await Promise.resolve()
        .then(() => wrapper.vm[action]())
        .catch(() => undefined);
      await flush();
      expect(wrapper.vm[visible]).toBe(true);
      expect(
        wrapper.vm.isFollowUpVisible ||
          wrapper.vm.isPosFollowUpVisible ||
          wrapper.vm.isNegFollowUpVisible
      ).toBeFalsy();
      expect(server[key].isEnabled).toBe(true);
      expect(useSettingsStore()[key].isEnabled).toBe(true);
      await wrapper.vm[action]();
      expect(server[key].isEnabled).toBe(false);
      expect(wrapper.vm[visible]).toBe(false);
      if (action === 'choose') expect(wrapper.vm.isNegFollowUpVisible).toBe(true);
    }
  );
});
