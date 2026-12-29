import { mount, flushPromises, VueWrapper } from '@vue/test-utils';
import { createBootstrap } from 'bootstrap-vue-next';
import { createPinia, setActivePinia } from 'pinia';
import bootstrapComponents from '~/plugins/bootstrap';
import { useSettingsStore } from '~/stores/settings';
import InputDate from '~/components/InputDate.vue';
import fr from '~/i18n/locales/fr';

let wrapper: VueWrapper<any>;

function make(props = {}, mocks?: Record<string, unknown>) {
  wrapper = mount(InputDate as any, {
    attachTo: document.body,
    props: { modelValue: '2026-06-10', ...props },
    global: {
      plugins: [createBootstrap(), bootstrapComponents],
      mocks: { $i18n: { locale: 'en' }, ...mocks },
      stubs: { icon: true },
    },
  });
  return wrapper;
}

async function openCalendar(props = {}, mocks?: Record<string, unknown>) {
  make(props, mocks);
  await wrapper.find('button.input-date-toggle').trigger('click');
  await flushPromises();
  return wrapper;
}

const day = (date: string) => wrapper.find(`[data-date="${date}"]`);
const weekdays = () =>
  wrapper.findAll('[role="columnheader"]').map(w => w.attributes('aria-label'));
const focused = () => wrapper.find('[tabindex="0"][data-date]').attributes('data-date');
const press = (key: string, options = {}) =>
  wrapper.find('[role="grid"]').trigger('keydown', { key, ...options });

beforeEach(() => {
  setActivePinia(createPinia());
});
afterEach(() => wrapper?.unmount());

test.each(['Monday', 'Sunday', 'Saturday'])('starts the calendar week on %s', async startOfWeek => {
  useSettingsStore().$patch({ startOfWeek } as any);
  await openCalendar();
  expect(weekdays()).toHaveLength(7);
  expect(weekdays()[0]).toBe(startOfWeek);
  // Every date stands under its own weekday.
  const column = wrapper
    .findAll('[role="row"]')
    .slice(1)
    .map(row => row.findAll('[data-date]')[0].attributes('data-date'));
  for (const date of column)
    expect(new Date(date + 'T00:00:00Z').getUTCDay()).toBe(
      ['Sunday', 'Monday', '', '', '', '', 'Saturday'].indexOf(startOfWeek)
    );
});

test('follows changes to the setting', async () => {
  const settings = useSettingsStore();
  settings.$patch({ startOfWeek: 'Sunday' });
  await openCalendar();
  settings.$patch({ startOfWeek: 'Monday' });
  await wrapper.vm.$nextTick();
  expect(weekdays()[0]).toBe('Monday');
});

test('opens on the chosen date and emits a picked one as update:modelValue and change', async () => {
  await openCalendar();
  expect(day('2026-06-10').attributes('aria-selected')).toBe('true');
  expect(focused()).toBe('2026-06-10');
  await day('2026-06-12').trigger('click');
  expect(wrapper.emitted('update:modelValue')).toEqual([['2026-06-12']]);
  expect(wrapper.emitted('change')).toEqual([['2026-06-12']]);
  await flushPromises();
  expect(wrapper.vm.open).toBe(false);
});

test('shows all days of the month, whatever the time zone', async () => {
  await openCalendar({ modelValue: '2026-10-25' });
  const days = wrapper.findAll('[data-date^="2026-10"]').map(w => w.attributes('data-date'));
  expect(new Set(days).size).toBe(31);
  expect(days).toHaveLength(31);
});

test('disables the days and months outside min and max', async () => {
  await openCalendar({ min: '2026-06-05', max: '2026-06-20' });
  expect(day('2026-06-04').attributes('disabled')).toBeDefined();
  expect(day('2026-06-05').attributes('disabled')).toBeUndefined();
  expect(day('2026-06-20').attributes('disabled')).toBeUndefined();
  expect(day('2026-06-21').attributes('disabled')).toBeDefined();
  expect(wrapper.find('[title="Previous month"]').attributes('disabled')).toBeDefined();
  expect(wrapper.find('[title="Next month"]').attributes('disabled')).toBeDefined();
  await press('PageDown');
  expect(focused()).toBe('2026-06-20');
});

test('moves with the keyboard', async () => {
  useSettingsStore().$patch({ startOfWeek: 'Monday' });
  await openCalendar();
  const visited = [];
  for (const [key, options] of [
    ['ArrowRight'],
    ['ArrowDown'],
    ['Home'],
    ['End'],
    ['ArrowUp'],
    ['ArrowLeft'],
    ['PageDown'],
    ['PageUp', { shiftKey: true }],
  ] as [string, object?][]) {
    await press(key, options);
    visited.push(focused());
  }
  expect(visited).toEqual([
    '2026-06-11',
    '2026-06-18',
    '2026-06-15',
    '2026-06-21',
    '2026-06-14',
    '2026-06-13',
    '2026-07-13',
    '2025-07-13',
  ]);
  expect(document.activeElement).toBe(day('2025-07-13').element);
});

test('the reset button is optional and clears the date', async () => {
  await openCalendar();
  expect(wrapper.find('[data-testid="date-reset"]').exists()).toBe(false);
  await wrapper.setProps({ resetButton: true });
  await wrapper.find('[data-testid="date-reset"]').trigger('click');
  expect(wrapper.emitted('update:modelValue')).toEqual([['']]);
  await wrapper.setProps({ modelValue: '' });
  expect(wrapper.find('button.input-date-toggle').text()).toBe('No date selected');
});

test('takes the labels and the names of months from the active language', async () => {
  const $t = (key: string) =>
    (key.split('.').reduce<any>((o, k) => (o == null ? null : o[k]), fr) as string | null) ?? key;
  await openCalendar({ resetButton: true }, { $t, $i18n: { locale: 'fr' } });
  expect(wrapper.find('[data-testid="date-reset"]').text()).toBe('Réinitialiser');
  expect(wrapper.find('[role="group"]').attributes('aria-label')).toBe('Navigation du calendrier');
  expect(wrapper.find('.input-date-month').text()).toBe('juin 2026');
  expect(day('2026-06-10').attributes('aria-label')).toContain('Date sélectionnée');
  await wrapper.setProps({ modelValue: '' });
  expect(wrapper.find('button.input-date-toggle').text()).toBe('Aucune date sélectionnée');
});
