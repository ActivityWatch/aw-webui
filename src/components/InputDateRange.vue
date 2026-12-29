<template lang="pug">
//- The dates of a range (YYYY-MM-DD), with optional times (HH:mm) when
//- allowTime is set: the Timeline's inputs, also the export dialog's.
span.d-inline-flex.flex-wrap.align-items-center
  //- A date and its time wrap together, so a narrow dialog shows which is whose.
  span.d-inline-flex.align-items-center
    input-date.me-1(
      :model-value="start", @update:model-value="$emit('update:start', $event)", :max="end || undefined"
      :reset-button="clearableStart"
      :aria-label="$t('ui.timeInterval.startDate')"
    )
    input.form-control.form-control-sm.me-1(
      v-if="allowTime", type="time", :value="startTime", style="width: auto"
      @input="$emit('update:startTime', $event.target.value || null)"
      :aria-label="$t('ui.timeInterval.startTime')"
    )
  span.d-inline-flex.align-items-center
    input-date.me-1(
      :model-value="end", @update:model-value="$emit('update:end', $event)", :min="start || undefined"
      :placeholder="$t('ui.timeInterval.optional')", reset-button
      :aria-label="$t('ui.timeInterval.endDate')"
    )
    input.form-control.form-control-sm.me-1(
      v-if="allowTime", type="time", :value="endTime", style="width: auto"
      @input="$emit('update:endTime', $event.target.value || null)"
      :aria-label="$t('ui.timeInterval.endTime')"
    )
</template>

<script lang="ts">
import InputDate from '~/components/InputDate.vue';

export default {
  name: 'InputDateRange',
  components: { InputDate },
  props: {
    start: { type: String, default: null },
    end: { type: String, default: null },
    startTime: { type: String, default: null },
    endTime: { type: String, default: null },
    allowTime: { type: Boolean, default: false },
    // The Timeline needs a start; an export may leave it open.
    clearableStart: { type: Boolean, default: false },
  },
  emits: ['update:end', 'update:endTime', 'update:start', 'update:startTime'],
};
</script>
