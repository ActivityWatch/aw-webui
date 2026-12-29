<template lang="pug">
//- Date picker that honours the "Start of week" setting.
//- Native <input type="date"> takes its first weekday from the browser
//- locale and can't be configured, so the calendar is drawn here.
b-dropdown(
  ref="dropdown"
  v-model="open"
  size="sm"
  variant="link"
  no-caret
  lazy
  strategy="fixed"
  role="dialog"
  menu-class="input-date-menu"
  wrapper-class="dropdown input-date"
  :toggle-class="['form-control', 'form-control-sm', 'input-date-toggle', $attrs.class]"
  :aria-label="toggleLabel"
  @shown="focusActiveDay"
)
  template(#button-content)
    icon(name="regular/calendar")
    span.flex-grow-1(:title="title") {{ modelValue ? formatDate(modelValue) : emptyText }}
  li.input-date-calendar(@keydown.esc.stop="close")
    div.input-date-nav(role="group" :aria-label="$t('datepicker.nav')")
      button.btn.btn-sm(
        v-for="step in steps"
        :key="step.label"
        type="button"
        :title="$t(step.label)"
        :aria-label="$t(step.label)"
        :disabled="step.months !== 0 && !monthAllowed(step.months)"
        @click="step.months === 0 ? showToday() : moveMonths(step.months)"
      ) {{ step.text }}
    div.input-date-month(aria-live="polite") {{ monthTitle }}
    div.input-date-grid(
      role="grid"
      :aria-label="$t('datepicker.calendar')"
      @keydown="onKeydown"
    )
      div.input-date-week(role="row")
        span(v-for="day in weekdayNames" :key="day.long" role="columnheader" :aria-label="day.long") {{ day.short }}
      div.input-date-week(v-for="week in weeks" :key="week[0]" role="row")
        button.btn.btn-sm.input-date-day(
          v-for="day in week"
          :key="day"
          type="button"
          role="gridcell"
          :data-date="day"
          :class="{ 'btn-primary': day === modelValue, 'input-date-today': day === today, 'input-date-other': day.slice(0, 7) !== active.slice(0, 7) }"
          :tabindex="day === active ? 0 : -1"
          :aria-selected="day === modelValue ? 'true' : 'false'"
          :aria-label="dayLabel(day)"
          :disabled="!allowed(day)"
          @click="pick(day)"
        ) {{ Number(day.slice(8)) }}
    div.text-end.mt-1(v-if="resetButton")
      button.btn.btn-sm.btn-outline-danger(type="button" data-testid="date-reset" @click="pick('')") {{ $t('datepicker.resetButton') }}
</template>

<script lang="ts">
import moment from 'moment';
import { useSettingsStore } from '~/stores/settings';

// Weekday numbers, 0 = Sunday
const WEEKDAYS: Record<string, number> = {
  Sunday: 0,
  Monday: 1,
  Saturday: 6,
};

// Dates are plain YYYY-MM-DD strings, calculated in UTC so that no time zone
// or daylight saving change can move them.
const FORMAT = 'YYYY-MM-DD';
const add = (date: string, amount: number, unit: 'days' | 'months') =>
  moment.utc(date).add(amount, unit).format(FORMAT);

export default {
  name: 'InputDate',
  // The dropdown draws no element around its button inside an input group, so the
  // class goes to the button.
  inheritAttrs: false,
  props: {
    modelValue: { type: String, default: '' },
    min: { type: String, default: null },
    max: { type: String, default: null },
    placeholder: { type: String, default: undefined },
    ariaLabel: { type: String, default: undefined },
    title: { type: String, default: undefined },
    resetButton: { type: Boolean, default: false },
  },
  emits: ['update:modelValue', 'change'],
  data() {
    return {
      settingsStore: useSettingsStore(),
      open: false,
      today: moment().format(FORMAT),
      // The day that has the keyboard focus; its month is the one shown.
      active: moment().format(FORMAT),
      steps: [
        { label: 'datepicker.prevYear', text: '«', months: -12 },
        { label: 'datepicker.prevMonth', text: '‹', months: -1 },
        { label: 'datepicker.currentMonth', text: '●', months: 0 },
        { label: 'datepicker.nextMonth', text: '›', months: 1 },
        { label: 'datepicker.nextYear', text: '»', months: 12 },
      ],
    };
  },
  computed: {
    startWeekday(): number {
      return WEEKDAYS[this.settingsStore.startOfWeek] ?? 1;
    },
    emptyText(): string {
      return this.placeholder || this.$t('datepicker.noDateSelected');
    },
    toggleLabel(): string {
      const value = this.modelValue ? this.formatDate(this.modelValue) : this.emptyText;
      return this.ariaLabel ? `${this.ariaLabel}: ${value}` : value;
    },
    monthTitle(): string {
      return this.format(this.active, { month: 'long', year: 'numeric' });
    },
    weeks(): string[][] {
      const first = this.active.slice(0, 8) + '01';
      const offset = (moment.utc(first).day() - this.startWeekday + 7) % 7;
      const rows = Math.ceil((offset + moment.utc(first).daysInMonth()) / 7);
      return Array.from({ length: rows }, (_, row) =>
        Array.from({ length: 7 }, (__, col) => add(first, row * 7 + col - offset, 'days'))
      );
    },
    weekdayNames(): { short: string; long: string }[] {
      return this.weeks[0].map(day => ({
        short: this.format(day, { weekday: 'short' }),
        long: this.format(day, { weekday: 'long' }),
      }));
    },
  },
  watch: {
    // Set before the calendar renders, so it opens on the chosen date.
    open(isOpen: boolean) {
      if (!isOpen) return;
      this.today = moment().format(FORMAT);
      this.active = this.clamp(this.modelValue || this.today);
    },
  },
  methods: {
    format(date: string, options: Intl.DateTimeFormatOptions): string {
      // Western digits in every language, like the rest of the interface.
      return new Intl.DateTimeFormat(this.$i18n ? this.$i18n.locale : undefined, {
        timeZone: 'UTC',
        numberingSystem: 'latn',
        calendar: 'gregory',
        ...options,
      } as Intl.DateTimeFormatOptions).format(new Date(date + 'T00:00:00Z'));
    },
    formatDate(date: string): string {
      return this.format(date, { year: 'numeric', month: '2-digit', day: '2-digit' });
    },
    dayLabel(day: string): string {
      const label = this.format(day, {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
      const notes = [
        day === this.modelValue && this.$t('datepicker.selected'),
        day === this.today && this.$t('datepicker.today'),
      ].filter(Boolean);
      return notes.length > 0 ? `${label} (${notes.join(', ')})` : label;
    },
    allowed(day: string): boolean {
      return !(this.min && day < this.min) && !(this.max && day > this.max);
    },
    clamp(day: string): string {
      if (this.max && day > this.max) return this.max;
      if (this.min && day < this.min) return this.min;
      return day;
    },
    // Whether any day of the month this many months away can be chosen.
    monthAllowed(months: number): boolean {
      const month = add(this.active.slice(0, 8) + '01', months, 'months').slice(0, 7);
      return (
        !(this.min && month < this.min.slice(0, 7)) && !(this.max && month > this.max.slice(0, 7))
      );
    },
    moveMonths(months: number) {
      this.active = this.clamp(add(this.active, months, 'months'));
    },
    showToday() {
      this.active = this.clamp(this.today);
    },
    onKeydown(event: KeyboardEvent) {
      const weekday = (moment.utc(this.active).day() - this.startWeekday + 7) % 7;
      const forward = document.documentElement.dir === 'rtl' ? -1 : 1;
      const next = {
        ArrowLeft: () => add(this.active, -forward, 'days'),
        ArrowRight: () => add(this.active, forward, 'days'),
        ArrowUp: () => add(this.active, -7, 'days'),
        ArrowDown: () => add(this.active, 7, 'days'),
        Home: () => add(this.active, -weekday, 'days'),
        End: () => add(this.active, 6 - weekday, 'days'),
        PageUp: () => add(this.active, event.shiftKey ? -12 : -1, 'months'),
        PageDown: () => add(this.active, event.shiftKey ? 12 : 1, 'months'),
      }[event.key];
      if (!next) return;
      // The dropdown would move between menu items with the arrow keys.
      event.preventDefault();
      event.stopPropagation();
      this.active = this.clamp(next());
      this.focusActiveDay();
    },
    async focusActiveDay() {
      await this.$nextTick();
      const root = (this.$refs.dropdown as { $el?: HTMLElement } | undefined)?.$el?.parentElement;
      root?.querySelector<HTMLElement>(`[data-date="${this.active}"]`)?.focus();
    },
    close() {
      this.open = false;
    },
    pick(day: string) {
      this.close();
      this.$emit('update:modelValue', day);
      // Emit change as well so callers used to native date inputs can listen for it
      this.$emit('change', day);
    },
  },
};
</script>

<style lang="scss">
// Not scoped: the toggle and the menu belong to the dropdown component.
.input-date-toggle.btn {
  display: flex;
  align-items: center;
  color: inherit;
  text-align: start;
  text-decoration: none;
  white-space: nowrap;
  border-color: #ced4da;
}

.input-date-menu {
  padding: 0.5rem;
}

.input-date-nav {
  display: flex;
  justify-content: space-between;

  .btn {
    font-size: 1.1rem;
    line-height: 1.2;
  }

  .btn:disabled {
    border-color: transparent;
  }
}

.input-date-month {
  font-weight: bold;
  text-align: center;
}

.input-date-week {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  width: 16rem;
  font-size: 0.8rem;
  text-align: center;
}

.input-date-day {
  width: 2rem;
  margin: auto;
  padding: 0.3rem 0;
  font-weight: bold;
  border-radius: 50%;

  &:disabled {
    border-color: transparent;
  }

  &.btn-primary {
    color: #fff !important;
    background-color: #0062cc;
  }
}

.input-date-other {
  font-weight: normal;
  color: var(--bs-secondary-color) !important;
}

.input-date-today {
  font-weight: bold;
  text-decoration: underline;
}
</style>
