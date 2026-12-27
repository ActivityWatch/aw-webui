<template lang="pug">
div
  b-row
    b-col(cols="12", md="6").mb-2
      b-form-group(:label="$t('ui.topBucket.bucket')")
        b-form-select(
          v-model="selectedBucketId",
          :options="bucketOptions",
          :disabled="disabled || bucketOptions.length === 0 || loading"
        )
    b-col(cols="12", md="6").mb-2
      b-form-group
        template(#label="")
          span {{ $t('ui.topBucket.field') }}
          span.info-icon(
            :title="$t('ui.topBucket.fieldHelp')"
          ) i
        b-form-select(
          v-model="selectedField",
          :options="fieldSelectOptions",
          :disabled="disabled || !selectedBucketId || loading"
        )
        b-form-input.mt-2(
          v-if="selectedField === '__custom' || fieldOptions.length === 0",
          v-model="customField",
          :placeholder="$t('ui.topBucket.fieldPlaceholder')",
          :disabled="disabled || loading"
        )
  b-alert.mt-2(v-if="error", show, variant="danger") {{ error }}
  b-alert.mt-2(v-else-if="!selectedBucketId" show variant="info")
    | {{ $t('ui.topBucket.selectWatcher') }}
  b-alert.mt-2(v-else-if="!loading && aggregated.length === 0" show variant="warning")
    | {{ $t('ui.topBucket.noEvents') }}
  b-alert.mt-2(v-else-if="!loading && fieldMissing" show variant="warning")
    | {{ $t('ui.topBucket.fieldMissing', { field: selectedFieldValue }) }}

  div.mt-2
    div.text-center.py-4(v-if="loading")
      b-spinner(small type="grow" :label="$t('common.loading')")
      span.ml-2 {{ $t('ui.topBucket.loadingEvents') }}
    aw-summary(
      v-else-if="aggregated.length && !fieldMissing",
      :fields="aggregated",
      :namefunc="namefunc",
      :hoverfunc="hoverfunc",
      :colorfunc="colorfunc",
      with_limit
    )
    div.text-muted.text-center.py-4(v-else-if="!fieldMissing")
      | {{ $t('ui.topBucket.pickField') }}
</template>

<script lang="ts">
import _ from 'lodash';
import { earliestEventInBucket, rangeCoveringEarliest } from '~/util/earliestEvent';
import { useActivityStore } from '~/stores/activity';
import { useBucketsStore } from '~/stores/buckets';
import { getClient } from '~/util/awclient';
import { bucketPrefixChoices, bucketsForSelection } from '~/util/bucketPrefix';
import { timeperiodEnd } from '~/util/timeperiod';
interface AggregatedEvent {
  duration: number;
  data: Record<string, any>;
}
function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.join(' > ');
  if (value === null || value === undefined) return 'Unknown';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
// Watcher values are JSON-like. Keep type and structure separate from presentation;
// object property insertion order is not part of value identity, array order is.
function valueIdentity(value: unknown): unknown {
  if (value === null || value === undefined) return ['unknown'];
  if (Array.isArray(value)) return ['array', value.map(valueIdentity)];
  if (typeof value === 'object') {
    return [
      'object',
      Object.keys(value)
        .sort()
        .map(key => [key, valueIdentity(value[key])]),
    ];
  }
  return [typeof value, value];
}
export default {
  name: 'aw-top-bucket-data',
  props: {
    initialBucketId: { type: String, default: '' },
    initialField: { type: String, default: '' },
    initialCustomField: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
  },
  data() {
    return {
      bucketsStore: useBucketsStore(),
      activityStore: useActivityStore(),
      selectedBucketId: this.initialBucketId || '',
      selectedField: this.initialField || '',
      customField: this.initialCustomField || '',
      fieldOptions: [] as string[],
      events: [] as any[],
      aggregated: [] as AggregatedEvent[],
      // bucket id -> earliest event, for All time (see queryRange)
      earliestByBucket: {} as Record<string, Date | null>,
      loading: false,
      error: '',
      loadGeneration: 0,
      // Set when the bucket is changed here: the next load replaces a field
      // the new bucket doesn't have. A saved view keeps its field and says so.
      refitField: false,
    };
  },
  computed: {
    bucketOptions(): ({ value: string; text: string } | { label: string; options: any[] })[] {
      const buckets = this.bucketsStore.buckets;
      const single = buckets.map(b => ({
        value: b.id,
        text: `${b.id} (${b.type || this.$t('common.unknown')})`,
      }));
      // A watcher that runs on several devices can be selected by its prefix,
      // which combines all of them and keeps a saved view host-independent.
      const prefixes = bucketPrefixChoices(buckets, this.selectedBucketId);
      if (prefixes.length === 0) return single;
      return [
        {
          label: this.$t('activity.allDevices'),
          options: prefixes.map(({ prefix, count }) => ({
            value: prefix,
            text: `${prefix}* (${count})`,
          })),
        },
        ...single,
      ];
    },
    // Bucket ids the current selection loads: one bucket, or every bucket
    // matching a prefix.
    selectedBucketIds(): string[] {
      return bucketsForSelection(this.selectedBucketId, this.bucketsStore.buckets || []);
    },
    fieldSelectOptions(): { value: string; text: string }[] {
      const options = this.fieldOptions.map(f => ({ value: f, text: f }));
      // A saved field this bucket doesn't have stays visible in the box.
      const field = this.selectedField;
      if (field && field !== '__custom' && !this.fieldOptions.includes(field)) {
        options.unshift({ value: field, text: field });
      }
      options.push({ value: '__custom', text: this.$t('ui.topBucket.customField') });
      return options;
    },
    selectedFieldValue(): string {
      if (this.selectedField === '__custom') return this.customField;
      return this.selectedField;
    },
    // No loaded event has the chosen field, so every event would be one bar
    // called "Unknown".
    fieldMissing(): boolean {
      const field = (this.selectedFieldValue || '').trim();
      return !!field && this.events.length > 0 && !this.hasField(field);
    },
    timeRange(): { start: string; end: string } | null {
      const opts = this.activityStore.query_options;
      if (!opts || !opts.timeperiod) return null;
      const start = opts.timeperiod.start;
      const end = timeperiodEnd(opts.timeperiod).toISOString();
      return { start, end };
    },
    namefunc(): (e: AggregatedEvent) => string {
      return e => e.data.display;
    },
    hoverfunc(): (e: AggregatedEvent) => string {
      return e => e.data.display;
    },
    colorfunc(): (e: AggregatedEvent) => string {
      return e => e.data.colorKey;
    },
  },
  watch: {
    disabled(value) {
      // Field discovery can finish during a save. Forward the resulting
      // selection once the parent accepts draft updates again.
      if (!value) this.emitSelection();
    },
    selectedBucketId: function () {
      this.refitField = true;
      this.emitSelection();
      // Drop the cached earliest for the newly selected buckets: they may have
      // gained older events since they were last viewed (an import while the
      // page stayed open), and a plain switch should reflect that without a Refresh.
      const rest = { ...this.earliestByBucket };
      for (const bucketId of this.selectedBucketIds) delete rest[bucketId];
      this.earliestByBucket = rest;
      this.loadEvents();
    },
    selectedField: function () {
      this.refitField = false; // Chosen for this bucket
      this.emitSelection();
      this.aggregate();
    },
    customField: function () {
      if (this.selectedField === '__custom') {
        this.refitField = false;
        this.emitSelection();
        this.aggregate();
      }
    },
    timeRange() {
      this.loadEvents();
    },
  },
  async mounted() {
    await this.bucketsStore.ensureLoaded();
    this.setDefaultBucket();
    this.emitSelection();
    if (this.selectedBucketId) {
      await this.loadEvents();
    }
  },
  methods: {
    setDefaultBucket() {
      if (this.selectedBucketId) return;
      const host = this.activityStore.query_options && this.activityStore.query_options.host;
      const byHost = host ? this.bucketsStore.buckets.filter(b => b.hostname === host) : [];
      if (byHost.length > 0) {
        this.selectedBucketId = byHost[0].id;
      } else if (this.bucketsStore.buckets.length > 0) {
        this.selectedBucketId = this.bucketsStore.buckets[0].id;
      }
    },
    // The shared range, widened for All time to the selected bucket's own
    // earliest event: the All time start only considers the host's standard
    // buckets, so e.g. an older imported bucket would otherwise be cut off.
    async queryRange(
      bucketId: string,
      generation: number
    ): Promise<{ start: string; end: string } | null> {
      const range = this.timeRange;
      const opts = this.activityStore.query_options;
      if (!range || !opts || !opts.all_time) return range;
      // A forced refresh must re-check the bucket's earliest event, so events
      // imported while the page stayed open are not left out of All time.
      if (opts.force || !(bucketId in this.earliestByBucket)) {
        const bucket = this.bucketsStore.getBucket(bucketId);
        // A miss (store still loading, or restored initialBucketId not in
        // the list yet) must not poison the cache with null — Refresh would
        // then be the only retry. Empty buckets still cache null below.
        if (!bucket) {
          return range;
        }
        const client = getClient();
        const earliest = await earliestEventInBucket(bucket, (id, params) =>
          client.getEvents(id, params)
        );
        if (generation !== this.loadGeneration) return null;
        this.earliestByBucket = { ...this.earliestByBucket, [bucketId]: earliest };
      }
      return rangeCoveringEarliest(range, this.earliestByBucket[bucketId]);
    },
    async loadEvents() {
      // A bucket can have overlapping date/refresh requests, or be selected
      // again after A -> B -> A. Bucket equality alone cannot identify its owner.
      const generation = ++this.loadGeneration;
      const bucketIds = bucketsForSelection(this.selectedBucketId, this.bucketsStore.buckets || []);
      this.error = '';
      this.aggregated = [];
      this.events = [];
      this.fieldOptions = [];
      if (!this.selectedBucketId || !this.timeRange) {
        this.loading = false;
        return;
      }
      this.loading = true;
      try {
        // A prefix covers several buckets; each gets its own All time range.
        const results = await Promise.all(
          bucketIds.map(async bucketId => {
            const range = await this.queryRange(bucketId, generation);
            if (!range || generation !== this.loadGeneration) return null;
            return getClient().getEvents(bucketId, {
              start: range.start,
              end: range.end,
              limit: -1,
            });
          })
        );
        if (generation !== this.loadGeneration || results.includes(null)) return;
        this.events = [].concat(...results);
        this.fieldOptions = this.extractFields(this.events);
        if (this.refitField && this.events.length > 0) {
          this.refitField = false;
          const field = (this.selectedFieldValue || '').trim();
          if (!field || !this.hasField(field)) this.selectedField = '';
        }
        if (!this.selectedField && this.fieldOptions.length > 0) {
          this.selectedField = this.fieldOptions[0];
        } else if (!this.selectedField && this.fieldOptions.length === 0) {
          this.selectedField = '__custom';
        }
        this.aggregate();
      } catch (err) {
        // A superseded run must not clobber the results of a newer one.
        if (generation !== this.loadGeneration) return;
        console.error(err);
        this.events = [];
        this.fieldOptions = [];
        this.error = err?.message || this.$t('ui.topBucket.loadError');
      } finally {
        // A superseded run must not hide a newer in-flight load.
        if (generation === this.loadGeneration) this.loading = false;
      }
    },
    extractFields(events: any[]): string[] {
      // Sample first 100 events for field discovery (performance vs coverage tradeoff)
      const keys = new Set<string>();
      events.slice(0, 100).forEach(e => {
        Object.keys(e.data || {}).forEach(k => keys.add(k));
      });
      return Array.from(keys).sort();
    },
    // A key the box offers is a raw key of `data`, and may itself contain a dot
    // ("a.b"). Try it as a plain key first. A custom field is a path the user
    // typed, so it keeps lodash path semantics ("data.title" is `title`).
    hasField(field: string): boolean {
      return this.events.some(e => this.fieldPresent(e, field));
    },
    rawKey(e: any, field: string): boolean {
      return (
        this.selectedField !== '__custom' &&
        !!e.data &&
        Object.prototype.hasOwnProperty.call(e.data, field)
      );
    },
    fieldPresent(e: any, field: string): boolean {
      if (this.rawKey(e, field)) return true;
      return _.has(e, field.startsWith('data.') ? field : `data.${field}`);
    },
    fieldValue(e: any, field: string): any {
      if (this.rawKey(e, field)) return e.data[field];
      return _.get(e, field.startsWith('data.') ? field : `data.${field}`);
    },
    aggregate() {
      const fieldValue = (this.selectedFieldValue || '').trim();
      if (!fieldValue) {
        this.aggregated = [];
        return;
      }
      // Even though the user should start the manual data fields with "data", we want
      // to gracefully let it pass. Chances are there are no nested data.data.title.
      const grouped = new Map<string, AggregatedEvent>();
      this.events.forEach(e => {
        const value = this.fieldValue(e, fieldValue);
        const display = formatValue(value);
        const key = JSON.stringify(valueIdentity(value));
        if (!grouped.has(key)) {
          grouped.set(key, {
            duration: 0,
            data: { display, raw: value, colorKey: display },
          });
        }
        const entry = grouped.get(key);
        entry.duration += e.duration || 0;
      });
      const rows = Array.from(grouped.values());
      const labelCounts = new Map<string, number>();
      rows.forEach(e =>
        labelCounts.set(e.data.display, (labelCounts.get(e.data.display) || 0) + 1)
      );
      // Reserve original labels so generated annotations cannot hide a literal
      // string with that same spelling. Ordinary string names stay unchanged.
      const usedLabels = new Set(rows.map(e => e.data.display));
      rows.forEach(e => {
        if (labelCounts.get(e.data.display) < 2 || typeof e.data.raw === 'string') return;
        const raw = e.data.raw;
        const type = raw == null ? 'unknown' : Array.isArray(raw) ? 'array' : typeof raw;
        const text = Array.isArray(raw) ? JSON.stringify(raw) : e.data.display;
        const base = `${text} (${type})`;
        let label = base;
        let suffix = 2;
        while (usedLabels.has(label)) label = `${base} #${suffix++}`;
        usedLabels.add(label);
        e.data.display = label;
      });
      this.aggregated = rows.sort((a, b) => b.duration - a.duration);
    },
    emitSelection() {
      this.$emit('update-props', {
        bucketId: this.selectedBucketId,
        field: this.selectedField === '__custom' ? '__custom' : this.selectedField,
        customField: this.selectedField === '__custom' ? this.customField : '',
      });
    },
  },
};
</script>

<style scoped>
.info-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: 0.25rem;
  width: 1.15em;
  height: 1.15em;
  border: 1px solid #888;
  border-radius: 50%;
  font-size: 0.75em;
  color: #555;
  cursor: help;
}
</style>
