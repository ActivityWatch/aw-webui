<template lang="pug">
div
  div.d-sm-flex.justify-content-between
    div
      h5.mt-1.mb-2.mb-sm-0 {{ $t('settings.daystart.startOfDay') }}
    div
      b-input(type="time" size="sm" :key="startOfDayInputKey" :value="startOfDay" @change="startOfDay = $event" @blur="resetInvalidStartOfDay")
  small.text-muted
    | {{ $t('settings.daystart.startOfDayHelp') }}

  div.mt-3.d-sm-flex.justify-content-between
    div
      h5.mt-1.mb-2.mb-sm-0 {{ $t('settings.daystart.startOfWeek') }}
    div
      b-form-select(:text="startOfWeekLabel" size="sm" v-model="startOfWeek" variant="outline-dark" :options="weekOptions")
  small.text-muted
    | {{ $t('settings.daystart.startOfWeekHelp') }}
  p.small.text-danger.mt-1.mb-0(v-if="saveError" role="alert") {{ $t('settings.notifications.saveFailed', { error: saveError }) }}
</template>
<script lang="ts">
import { useSettingsStore } from '~/stores/settings';

const VALID_TIME = /^\d{2}:\d{2}(:\d{2})?$/;

export default {
  name: 'DaystartSettings',
  data() {
    return {
      settingsStore: useSettingsStore(),
      // Bumped on blur to reset the input to the stored value after an invalid
      // entry. Not bumped on change: browsers emit change with '' as soon as a
      // segment is blanked mid-edit, and remounting then would drop focus.
      startOfDayInputKey: 0,
      // Tracked per setting: the two controls save independently, so a result
      // for one must not hide or clear the other's failure.
      saveErrors: { startOfDay: '', startOfWeek: '' },
      saveSeqs: { startOfDay: 0, startOfWeek: 0 },
    };
  },
  computed: {
    saveError() {
      return this.saveErrors.startOfDay || this.saveErrors.startOfWeek;
    },
    startOfDay: {
      get: function () {
        return this.settingsStore.startOfDay;
      },
      set: function (value) {
        // Clearing the time input yields '', which would save a start of day
        // that get_hour_offset() parses as NaN ("NaN" hour labels).
        if (!VALID_TIME.test(value)) return;
        console.log('Set start of day to ' + value);
        this.reportSave('startOfDay', this.settingsStore.update({ startOfDay: value }));
      },
    },
    startOfWeek: {
      get: function () {
        return this.settingsStore.startOfWeek;
      },
      set: function (value) {
        console.log('Set start of week to ' + value);
        this.reportSave('startOfWeek', this.settingsStore.update({ startOfWeek: value }));
      },
    },
    weekOptions() {
      return [
        { value: 'Saturday', text: this.$t('settings.daystart.saturday') },
        { value: 'Sunday', text: this.$t('settings.daystart.sunday') },
        { value: 'Monday', text: this.$t('settings.daystart.monday') },
      ];
    },
    startOfWeekLabel() {
      const option = this.weekOptions.find(item => item.value === this.startOfWeek);
      return option?.text || this.startOfWeek;
    },
  },
  methods: {
    reportSave(key: 'startOfDay' | 'startOfWeek', saving: Promise<unknown>) {
      this.saveErrors[key] = '';
      // Saves of the same setting can overlap (two quick clicks); only the latest
      // one may report, so a slow failure of an older save cannot override a newer
      // success.
      const seq = ++this.saveSeqs[key];
      Promise.resolve(saving).catch(error => {
        if (seq !== this.saveSeqs[key]) return;
        // update() keeps a rejected value so a later save can retry it; say it
        // was not saved instead of letting the control look saved (#1415).
        this.saveErrors[key] = error instanceof Error ? error.message : String(error);
      });
    },
    resetInvalidStartOfDay(event: FocusEvent) {
      const value = (event.target as HTMLInputElement).value;
      if (!VALID_TIME.test(value)) this.startOfDayInputKey++;
    },
  },
};
</script>
