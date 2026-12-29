import { execFileSync } from 'child_process';
import path from 'path';
import moment from 'moment';
import { mount } from '@vue/test-utils';
import { h } from 'vue';
import { BAlert, createBootstrap } from 'bootstrap-vue-next';
import bootstrapComponents from '~/plugins/bootstrap';
import InputTimeIntervalComponent from '~/components/InputTimeInterval.vue';

// Tests call Options API members directly, which the Vue constructor type doesn't expose.
const InputTimeInterval: any = InputTimeIntervalComponent;

// Stand-in for InputDate so tests can type into a plain date input.
const InputDateStub = {
  props: ['modelValue', 'min', 'max', 'placeholder', 'ariaLabel'],
  emits: ['update:modelValue'],
  render() {
    return h('input', {
      type: 'date',
      'aria-label': this.ariaLabel,
      value: this.modelValue,
      onInput: e => this.$emit('update:modelValue', (e.target as HTMLInputElement).value),
    });
  },
};

describe('date range shifts', () => {
  function makeVm(start = null, end = null) {
    const $el = document.createElement('div');
    return { $el, start, end, mode: 'range', duration: 0, valueChanged: jest.fn() };
  }

  test.each([-7, -1, 1, 7])('does not populate an empty range when shifting %i days', days => {
    const vm = makeVm();

    InputTimeInterval.methods.shiftDays.call(vm, days);

    expect(vm.start).toBeNull();
    expect(vm.end).toBeNull();
    expect(vm.valueChanged).not.toHaveBeenCalled();
  });

  test('leaves an end-only range unchanged', () => {
    const vm = makeVm(null, '2026-10-17');

    InputTimeInterval.methods.shiftDays.call(vm, 1);

    expect(vm.start).toBeNull();
    expect(vm.end).toBe('2026-10-17');
    expect(vm.valueChanged).not.toHaveBeenCalled();
  });

  test('shifts a single-day range without filling in its optional end', () => {
    const vm = makeVm('2026-10-17');

    InputTimeInterval.methods.shiftDays.call(vm, -7);

    expect(vm.start).toBe('2026-10-10');
    expect(vm.end).toBeNull();
    expect(vm.valueChanged).toHaveBeenCalledTimes(1);
  });

  test('shifts both dates across a month boundary', () => {
    const vm = makeVm('2026-10-30', '2026-10-31');

    InputTimeInterval.methods.shiftDays.call(vm, 7);

    expect(vm.start).toBe('2026-11-06');
    expect(vm.end).toBe('2026-11-07');
    expect(vm.valueChanged).toHaveBeenCalledTimes(1);
  });

  test('Today explicitly initializes an empty range', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 9, 17, 12));
    try {
      const vm = makeVm();
      const today = moment().format('YYYY-MM-DD');

      InputTimeInterval.methods.setToday.call(vm);

      expect(vm.start).toBe(today);
      expect(vm.end).toBe(today);
      expect(vm.valueChanged).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

// Use the real Bootstrap controls: their v-model/change ordering is part of the contract.
describe('time interval controls', () => {
  let wrapper: any;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 9, 29, 12));
  });

  afterEach(() => {
    wrapper?.unmount();
    jest.useRealTimers();
  });

  function create(propsData = {}) {
    wrapper = mount(InputTimeIntervalComponent, {
      attachTo: document.body,
      props: { defaultDuration: 3600, maxDuration: 31 * 86400, ...propsData },
      global: {
        plugins: [createBootstrap(), bootstrapComponents],
        stubs: {
          icon: true,
          'input-date': InputDateStub,
        },
      },
    });
    return wrapper;
  }

  function lastRange() {
    return wrapper.emitted('update:modelValue').slice(-1)[0][0];
  }

  function expectSeconds(seconds) {
    const [start, end] = lastRange();
    expect(end.diff(start, 'seconds', true)).toBe(seconds);
  }

  async function mode(value) {
    await wrapper.find(`input[type="radio"][value="${value}"]`).setValue(true);
  }

  async function dates(start, end = '') {
    await mode('range');
    await wrapper.find('input[aria-label="Start date"]').setValue(start);
    await wrapper.find('input[aria-label="End date (optional)"]').setValue(end);
  }

  function button(text) {
    return wrapper.findAll('button').find(b => b.text() === text);
  }

  test('a stale checked duration becomes selectable again after choosing another', async () => {
    create({ defaultDuration: 900 });
    await wrapper.vm.$nextTick();
    const half = wrapper.find('input[value="1800"]').element as HTMLInputElement;
    const hour = wrapper.find('input[value="3600"]').element as HTMLInputElement;

    // Model a browser checked state that no longer matches Vue's duration.
    // Native clicks do not synthesize change for an already-checked radio.
    half.checked = true;
    hour.click();
    await wrapper.vm.$nextTick();
    expectSeconds(3600);
    expect(half.checked).toBe(false);

    half.click();
    await wrapper.vm.$nextTick();
    expectSeconds(1800);
    expect(hour.checked).toBe(false);
  });

  test('quick durations can be selected repeatedly', async () => {
    create({ defaultDuration: 900 });
    await wrapper.vm.$nextTick();
    for (const seconds of [1800, 7200, 1800, 900]) {
      (wrapper.find(`input[value="${seconds}"]`).element as HTMLInputElement).click();
      await wrapper.vm.$nextTick();
      expectSeconds(seconds);
      expect(wrapper.findAll('input[name^="duration-"]:checked').length).toBe(1);
    }
  });

  test('quick duration radio groups are independent across component instances', async () => {
    const first = create({ defaultDuration: 900 });
    try {
      create({ defaultDuration: 1800 });
      await wrapper.vm.$nextTick();
      const firstEvents = first.emitted('update:modelValue').length;
      const hourId = wrapper.find('input[value="3600"]').attributes('id');
      (wrapper.find(`label[for="${hourId}"]`).element as HTMLLabelElement).click();
      await wrapper.vm.$nextTick();
      expectSeconds(3600);
      expect(first.emitted('update:modelValue').length).toBe(firstEvents);
      expect(first.find('input[value="900"]').element.checked).toBe(true);
      expect(wrapper.find('input[value="3600"]').element.checked).toBe(true);
      expect(first.find('input[value="900"]').attributes('name')).not.toBe(
        wrapper.find('input[value="900"]').attributes('name')
      );

      const secondEvents = wrapper.emitted('update:modelValue').length;
      const twoHoursId = first.find('input[value="7200"]').attributes('id');
      (first.find(`label[for="${twoHoursId}"]`).element as HTMLLabelElement).click();
      await first.vm.$nextTick();
      const [start, end] = first.emitted('update:modelValue').slice(-1)[0][0];
      expect(end.diff(start, 'seconds', true)).toBe(7200);
      expect(wrapper.emitted('update:modelValue').length).toBe(secondEvents);
      expect(wrapper.find('input[value="3600"]').element.checked).toBe(true);
    } finally {
      first.unmount();
    }
  });

  test.each(['Apply', 'Today', 'Shift'])(
    '%s preserves the selected relative duration across mode changes and refresh',
    async action => {
      create({ defaultDuration: 7200 });
      expectSeconds(7200);
      // A subsequent user choice, not just the default, must survive.
      await wrapper.find('input[value="10800"]').setValue(true);
      expectSeconds(10800);
      await dates('2026-10-27', '2026-10-28');
      if (action === 'Apply') await button('Apply').trigger('click');
      if (action === 'Today')
        await wrapper.find('input[aria-label="Jump to today"]').trigger('click');
      if (action === 'Shift')
        await wrapper.find('input[aria-label="Shift forward one day"]').trigger('click');
      expect(lastRange()[1].isAfter(lastRange()[0])).toBe(true);
      await button('Refresh').trigger('click');
      await mode('last_duration');
      expectSeconds(10800);
      expect(wrapper.find('input[value="10800"]').element.checked).toBe(true);
      jest.advanceTimersByTime(10000);
      await button('Refresh').trigger('click');
      expectSeconds(10800);
      expect(lastRange()[1].valueOf()).toBe(Date.now());
      // Editing an inactive date range must not prevent relative refresh or quick choices.
      await mode('range');
      await wrapper.find('input[aria-label="End date (optional)"]').setValue('2020-01-01');
      await mode('last_duration');
      await wrapper.find('input[value="900"]').setValue(true);
      expectSeconds(900);
    }
  );

  test.each([
    ['2026-01-01', '2026-01-31', 31 * 86400, true, '2026-02-01'],
    ['2026-01-01', '2026-02-01', 31 * 86400, false, null],
    ['2026-01-01', '2026-01-01', 86400, true, '2026-01-02'],
    ['2026-01-01', '', 86400, true, '2026-01-02'],
    ['2026-01-01', '', 3600, false, null],
    ['2026-01-01', '2026-02-01', null, true, '2026-02-02'],
    ['2026-01-02', '2026-01-01', null, false, null],
    ['', '', null, false, null],
  ])(
    'validates the emitted exclusive interval: %s through %s (cap %s)',
    async (start, end, maxDuration, allowed, exclusiveEnd) => {
      create({ maxDuration });
      await dates(start, end);
      const apply = button('Apply');
      expect(apply.element.disabled).toBe(!allowed);
      const before = wrapper.emitted('update:modelValue').length;
      // Method guard must agree with the disabled control too.
      wrapper.vm.applyRange();
      await wrapper.vm.$nextTick();
      expect(wrapper.emitted('update:modelValue').length).toBe(before + (allowed ? 1 : 0));
      if (allowed) {
        expect(lastRange()[0].format('YYYY-MM-DD')).toBe(start);
        expect(lastRange()[1].format('YYYY-MM-DD')).toBe(exclusiveEnd);
        if (maxDuration !== null)
          expect(lastRange()[1].diff(lastRange()[0], 'seconds', true)).toBeLessThanOrEqual(
            maxDuration
          );
      }
    }
  );

  test.each(['2026-06-10', '2026-06-11'])(
    'a blank end time preserves inclusive end date %s with a start time',
    async end => {
      create({ allowTime: true });
      await dates('2026-06-10', end);
      await wrapper.find('input[type="time"]').setValue('09:30');
      expect(button('Apply').element.disabled).toBe(false);
      await button('Apply').trigger('click');
      expect(lastRange()[0].format('YYYY-MM-DD HH:mm')).toBe('2026-06-10 09:30');
      expect(lastRange()[1].format('YYYY-MM-DD HH:mm')).toBe(
        moment(end).add(1, 'day').format('YYYY-MM-DD HH:mm')
      );
    }
  );

  test.each([
    ['11:00', true],
    ['09:00', false],
    ['09:30', false],
  ])('an end time %s without an end date uses the start date', async (endTime, allowed) => {
    create({ allowTime: true });
    await dates('2026-06-10');
    const times = wrapper.findAll('input[type="time"]');
    await times.at(0).setValue('09:30');
    await times.at(1).setValue(endTime);
    expect(button('Apply').element.disabled).toBe(!allowed);
    const before = wrapper.emitted('update:modelValue').length;
    wrapper.vm.applyRange();
    expect(wrapper.emitted('update:modelValue').length).toBe(before + (allowed ? 1 : 0));
    if (allowed) {
      expect(lastRange()[0].format('YYYY-MM-DD HH:mm')).toBe('2026-06-10 09:30');
      expect(lastRange()[1].format('YYYY-MM-DD HH:mm')).toBe(`2026-06-10 ${endTime}`);
    }
  });

  test('Today still emits after entering only a start time', async () => {
    create({ allowTime: true });
    await dates('2026-06-10');
    await wrapper.find('input[type="time"]').setValue('09:30');
    const before = wrapper.emitted('update:modelValue').length;
    await wrapper.find('input[aria-label="Jump to today"]').trigger('click');
    expect(wrapper.emitted('update:modelValue').length).toBe(before + 1);
    expect(lastRange()[0].format('YYYY-MM-DD HH:mm')).toBe('2026-10-29 09:30');
    expect(lastRange()[1].format('YYYY-MM-DD HH:mm')).toBe('2026-10-30 00:00');
  });

  // Such an input has the value '', like an empty one: the range would be whole days.
  test.each(['Apply', 'Refresh', 'Jump to today', 'Shift forward one day'])(
    '%s stops at a half filled time and says so',
    async action => {
      create({ allowTime: true });
      await dates('2026-06-10', '2026-06-11');
      const time = wrapper.find('input[type="time"]').element;
      const reportValidity = jest.fn(() => false);
      Object.defineProperties(time, {
        validity: { value: { badInput: true }, configurable: true },
        reportValidity: { value: reportValidity },
      });
      const before = wrapper.emitted('update:modelValue').length;
      const control = button(action) ?? wrapper.find(`input[aria-label="${action}"]`);
      await control.trigger('click');
      expect(reportValidity).toHaveBeenCalledTimes(1);
      expect(wrapper.emitted('update:modelValue')).toHaveLength(before);
      expect([wrapper.vm.start, wrapper.vm.end]).toEqual(['2026-06-10', '2026-06-11']);

      Object.defineProperty(time, 'validity', { value: { badInput: false } });
      await control.trigger('click');
      expect(wrapper.emitted('update:modelValue')).toHaveLength(before + 1);
    }
  );

  // A range from the URL fills the inputs, which then work as if typed in.
  describe('initial range', () => {
    const initial = {
      allowTime: true,
      initialStart: '2026-10-27T10:59:00Z',
      initialEnd: '2026-10-27T15:02:43.547Z',
    };
    // The time inputs hold whole seconds, so the end rounds up to stay in the range.
    const shown = [moment('2026-10-27T10:59:00Z'), moment('2026-10-27T15:02:44Z')];
    const shownRange = shown.map(time => time.valueOf());

    function emittedRange() {
      return lastRange().map(time => time.valueOf());
    }

    function inputs() {
      return ['Start date', 'Start time', 'End date (optional)', 'End time'].map(
        label => wrapper.find(`input[aria-label="${label}"]`).element.value
      );
    }

    test('opens on the range and shows it in the inputs', async () => {
      create(initial);
      await wrapper.vm.$nextTick();
      expect(wrapper.emitted('update:modelValue')).toHaveLength(1);
      expect(emittedRange()).toEqual(shownRange);
      expect(wrapper.find('input[type="radio"][value="range"]').element.checked).toBe(true);
      expect(inputs()).toEqual([
        shown[0].format('YYYY-MM-DD'),
        shown[0].format('HH:mm'),
        shown[1].format('YYYY-MM-DD'),
        shown[1].format('HH:mm:ss'),
      ]);
    });

    test('opens on the whole days of the range without the time inputs', () => {
      create({ ...initial, allowTime: false });
      expect(emittedRange()).toEqual([
        shown[0].clone().startOf('day').valueOf(),
        shown[1].clone().startOf('day').add(1, 'day').valueOf(),
      ]);
    });

    test.each([
      ['2026-10-27T10:59:00Z', null],
      [null, '2026-10-27T15:02:43Z'],
      ['not a date', '2026-10-27T15:02:43Z'],
    ])('ignores an unreadable range from %s to %s', (initialStart, initialEnd) => {
      create({ allowTime: true, initialStart, initialEnd });
      expect(wrapper.vm.mode).toBe('last_duration');
      expectSeconds(3600);
    });

    test.each([
      ['reversed', '2026-10-27T15:02:43Z', '2026-10-27T10:59:00Z'],
      ['empty', '2026-10-27T10:59:00Z', '2026-10-27T10:59:00Z'],
      ['too long', '2026-09-01T00:00:00Z', '2026-10-27T00:00:00Z'],
      // rounding to whole seconds must not make these a valid one-second range
      ['sub-second empty', '2026-10-27T10:59:00.500Z', '2026-10-27T10:59:00.500Z'],
      ['sub-second reversed', '2026-10-27T10:59:00.800Z', '2026-10-27T10:59:00.300Z'],
    ])('shows a %s range with a warning instead of opening on it', async (_case, start, end) => {
      create({ allowTime: true, initialStart: start, initialEnd: end });
      await wrapper.vm.$nextTick();
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
      expect(wrapper.find('.alert').exists()).toBe(true);
      expect(button('Apply').element.disabled).toBe(true);
    });

    test('Refresh keeps the range', async () => {
      create(initial);
      await button('Refresh').trigger('click');
      expect(wrapper.emitted('update:modelValue')).toHaveLength(2);
      expect(emittedRange()).toEqual(shownRange);
    });

    // Local times without an offset, so the cases hold in every time zone.
    test.each([
      ['a whole day', '2026-10-27T00:00', '2026-10-28T00:00', '10-29 00:00', '10-30 00:00'],
      ['a night', '2026-10-27T22:00', '2026-10-28T06:00', '10-29 00:00', '10-30 00:00'],
      ['part of a day', '2026-10-27T09:00', '2026-10-27T17:00', '10-29 09:00', '10-29 17:00'],
    ])('Today works after a link to %s', async (_case, initialStart, initialEnd, start, end) => {
      create({ allowTime: true, initialStart, initialEnd });
      await wrapper.vm.$nextTick();
      await wrapper.find('input[aria-label="Jump to today"]').trigger('click');
      expect(wrapper.findComponent(BAlert).exists()).toBe(false);
      expect(lastRange().map(time => time.format('MM-DD HH:mm'))).toEqual([start, end]);
    });

    test('a warning about the range goes away with the range', async () => {
      create({ allowTime: true, initialStart: '2026-10-27T12:00', initialEnd: '2026-10-27T11:00' });
      await wrapper.vm.$nextTick();
      expect(wrapper.findComponent(BAlert).exists()).toBe(true);
      await mode('last_duration');
      expectSeconds(3600);
      expect(wrapper.findComponent(BAlert).exists()).toBe(false);
      await mode('range');
      expect(wrapper.findComponent(BAlert).exists()).toBe(true);
    });

    test('opens on a new range when the props change', async () => {
      create({ allowTime: true });
      expectSeconds(3600);
      await wrapper.setProps(initial);
      expect(emittedRange()).toEqual(shownRange);
    });

    // e.g. the Timeline link removes the query without remounting the page
    test.each([
      ['removed', { initialStart: undefined, initialEnd: undefined }],
      ['unreadable', { initialStart: 'not a date' }],
    ])('returns to the default duration when the range is %s', async (_case, props) => {
      create({ ...initial, defaultDuration: 7200 });
      await wrapper.setProps(props);
      expect(wrapper.vm.mode).toBe('last_duration');
      expectSeconds(7200);
      expect(lastRange()[1].valueOf()).toBe(Date.now());
      const { start, startTime, end, endTime } = wrapper.vm;
      expect([start, startTime, end, endTime]).toEqual([null, null, null, null]);
    });
  });

  // Node reads TZ at startup; replay in a child so default UTC CI exercises DST too.
  const dstCases = [
    ['Europe/Stockholm', 'uses elapsed seconds across DST'],
    ['Asia/Beirut', 'Today works on a day without midnight'],
  ];
  if (!dstCases.some(([zone]) => zone === process.env.TZ)) {
    test.each(dstCases)(
      'replays DST cases in %s',
      (zone, pattern) => {
        expect(() =>
          execFileSync(
            process.execPath,
            [
              require.resolve('jest/bin/jest'),
              '--selectProjects',
              'jsdom',
              '--runInBand',
              '--coverage=false',
              '--runTestsByPath',
              __filename,
              `--testNamePattern=${pattern}`,
            ],
            {
              cwd: path.resolve(__dirname, '../..'),
              env: { ...process.env, TZ: zone },
              stdio: 'pipe',
              timeout: 60000,
            }
          )
        ).not.toThrow();
      },
      65000
    );
  }

  // Dates remain whole local days; maxDuration is an elapsed-seconds ceiling.
  const describeStockholm = process.env.TZ === 'Europe/Stockholm' ? describe : describe.skip;
  describeStockholm('DST boundaries', () => {
    test.each([
      ['2026-03-29', 23 * 3600, true],
      ['2026-10-25', 25 * 3600, false],
    ])('uses elapsed seconds across DST on %s', async (day, seconds, allowed) => {
      expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Europe/Stockholm');
      create({ maxDuration: 86400 });
      await dates(day);
      expect(wrapper.vm.value[1].diff(wrapper.vm.value[0], 'seconds')).toBe(seconds);
      expect(button('Apply').element.disabled).toBe(!allowed);
      const before = wrapper.emitted('update:modelValue').length;
      wrapper.vm.applyRange();
      expect(wrapper.emitted('update:modelValue').length).toBe(before + (allowed ? 1 : 0));
    });
  });

  // Lebanon's clocks go from 00:00 to 01:00 on this day, so 00:00 names no instant.
  const describeBeirut = process.env.TZ === 'Asia/Beirut' ? describe : describe.skip;
  describeBeirut('DST change at midnight', () => {
    test.each([
      ['a whole day', '2026-03-27T00:00', '2026-03-28T00:00'],
      ['a night', '2026-03-27T00:30', '2026-03-28T00:15'],
    ])(
      'Today works on a day without midnight after a link to %s',
      async (_case, initialStart, initialEnd) => {
        expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Beirut');
        jest.setSystemTime(new Date(2026, 2, 29, 12));
        create({ allowTime: true, initialStart, initialEnd });
        await wrapper.vm.$nextTick();
        await wrapper.find('input[aria-label="Jump to today"]').trigger('click');
        expect(wrapper.findComponent(BAlert).exists()).toBe(false);
        expect(lastRange()[0].format('MM-DD HH:mm')).toBe('03-29 01:00');
      }
    );
  });
});
