<template lang="pug">
div
  h3 {{ $t('nav.alerts') }}

  // TODO: Call this "goals" instead? (alerts is more general, but goals might fit the most common use better
  // TODO: Support 'less than' goals
  // TODO: Send notifications when goals met

  b-alert(variant="warning" show)
    | {{ $t('ui.alerts.earlyDev') }}

  b-alert(v-if="error" show variant="danger")
    | {{error}}

  b-alert(v-if="hostnames.length === 0" show variant="info")
    | {{ $t('ui.alerts.noHost') }}

  // Goals are counted for one device, so always say which.
  div.d-flex.align-items-center.mb-3(v-if="hostname")
    label.mb-0.mr-2(for="alerts-device") {{ $t('ui.bucketDetail.hostname') }}
    b-form-select#alerts-device(
      v-if="hostnames.length > 1"
      size="sm"
      :value="hostname"
      :options="hostnames"
      @change="onHostChange"
      style="width: auto"
    )
    b#alerts-device(v-else) {{ hostname }}

  b-card(v-for="alert in alerts", :key="alert.name")
    b-button.float-right(@click="deleteAlert(alert.name)" size="sm" variant="outline-danger" :disabled="saving")
      icon(name="trash")

    div {{ $t('ui.alerts.goalName') }}: {{ alert.name }}
    div {{ $t('ui.alerts.category') }}: {{ alert.category.join(" > ") }}
    div.text-danger(v-if="categoryMissing(alert.category)") {{ $t('ui.alerts.categoryMissing') }}
    div(v-else) {{ $t('ui.alerts.current') }}: {{ alertTime(alert.category) | friendlyduration }} / {{alert.goal}} {{ $t('ui.alerts.minutes') }}
      span(v-if="alertTime(alert.category) >= alert.goal * 60")
        icon.text-success(name="check")
      span(v-else)
        icon.text-muted(name="times")

  div.d-flex.align-items-center.mt-3
    b-btn(@click="check" variant="success" :disabled="!hostname") {{ $t('ui.alerts.check') }}
    b-form-checkbox.ml-3.mb-0(v-model="autorefresh", @change="toggleAutoRefresh", switch) {{ $t('ui.alerts.autoRefresh') }}

  small.text-muted(v-if="last_updated")
    | {{ $t('ui.alerts.lastUpdated') }} #[time(:datetime="last_updated && last_updated.toISOString && last_updated.toISOString()") {{ last_updated | friendlytime }}]

  hr

  div
    h4 {{ $t('ui.alerts.newAlert') }}
    b-form-group(:label="$t('ui.alerts.name')" label-cols-md=2)
      b-input(v-model="editing_alert.name")
    b-form-group(:label="$t('ui.alerts.category')" label-cols-md=2)
      b-select(v-model="editing_alert.category")
        option(v-for="category in categories" :value="category.value") {{ category.text }}
    b-form-group(:label="$t('ui.alerts.goal')" label-cols-md=2)
      b-input-group(:append="$t('ui.alerts.minutes')")
        b-input(v-model="editing_alert.goal" type="number")

    div
      b-btn(@click="addAlert" variant="success" :disabled="saving")
        icon(name="plus")
        | {{ $t('ui.alerts.add') }}
</template>

<style scoped lang="scss"></style>

<script lang="ts">
import _ from 'lodash';
import moment from 'moment';
import { canonicalEvents, querystr_to_array } from '~/queries';

import 'vue-awesome/icons/plus';
import 'vue-awesome/icons/check';
import 'vue-awesome/icons/times';
import 'vue-awesome/icons/trash';

import { useBucketsStore } from '~/stores/buckets';
import { useCategoryStore } from '~/stores/categories';
import { useSettingsStore } from '~/stores/settings';
import { get_day_start_with_offset } from '~/util/time';
import { deviceHostnames } from '~/util/hostnames';
import { cleanAlertGoal, cleanAlertGoals, getDefaultAlertGoals } from '~/util/alerts';

export default {
  name: 'Alerts',
  data() {
    return {
      bucketsStore: useBucketsStore(),
      categoryStore: useCategoryStore(),
      settingsStore: useSettingsStore(),

      // TODO: Support negative goals (avoid distractions)
      // Loaded from settings in mounted(); sample goals are seeded there only
      // when nothing has been stored yet.
      alerts: [],
      editing_alert: {},

      // Set while an add/delete is being persisted, to block duplicate writes.
      saving: false,

      alert_times: [],

      error: '',

      hostnames: [],
      hostname: '',
      // Counts device changes, so a check started before one can be told apart.
      host_changes: 0,

      last_updated: null,

      autorefresh: false,
      running_interval: null,

      // Options
      show_options: false,
      use_regex: true,
      filter_afk: true,
    };
  },
  computed: {
    categories: function () {
      return this.categoryStore.category_select(true, key => this.$t(key) as string);
    },
    categoryMissing: function () {
      // Only once categories are loaded, or every goal would be flagged first.
      return cat =>
        this.categoryStore.saved_snapshot !== null &&
        !_.isEqual(cat, ['Uncategorized']) &&
        !this.categoryStore.all_categories.some(c => _.isEqual(c, cat)) &&
        // A category in an inactive set comes back when that set is active again.
        // Active sets are in all_categories, without the names their tombstones hide.
        !this.categoryStore.category_sets.some(
          s =>
            !this.categoryStore.active_set_ids.includes(s.id) &&
            s.categories.some(c => _.isEqual(c.name.slice(0, cat.length), cat))
        );
    },
    alertTime: function () {
      return cat => {
        let time = 0;
        for (const { category, duration } of this.alert_times) {
          if (cat.every((segment, index) => category[index] === segment)) {
            time += duration;
          }
        }
        return time;
      };
    },
  },
  mounted: async function () {
    await this.settingsStore.ensureLoaded();
    // A stored empty list is a deliberate "no goals" and must be preserved;
    // only a first run (nothing ever stored) gets the sample goals.
    this.alerts = this.settingsStore.hasStoredAlerts
      ? cleanAlertGoals(this.settingsStore.alerts)
      : getDefaultAlertGoals();
    await this.bucketsStore.ensureLoaded();
    await this.categoryStore.load();
    // Filter to hosts that actually have the buckets we query against.
    // Prevents "There's no bucket named 'aw-watcher-afk_<host>'" when the
    // hosts list contains a stale hostname with only one orphan bucket.
    this.hostnames = deviceHostnames(
      this.bucketsStore.hosts.filter(
        h =>
          this.bucketsStore.bucketsWindow(h).length > 0 &&
          this.bucketsStore.bucketsAFK(h).length > 0
      )
    );
    this.hostname = this.hostnames[0];
  },
  beforeDestroy: function () {
    // Stop auto-refresh when leaving the view, or check() keeps querying every 10s.
    clearInterval(this.running_interval);
    this.running_interval = null;
  },
  methods: {
    addAlert: async function () {
      const goal = cleanAlertGoal(this.editing_alert);
      if (goal === null) {
        this.error = 'A goal needs a name, a category, and a positive number of minutes.';
        return;
      }
      // Goals are identified by name (delete filters on it, and it is the list
      // key), so a second goal with the same name would be deleted along with
      // the first.
      if (this.alerts.some(a => a.name === goal.name)) {
        this.error = `A goal named "${goal.name}" already exists. Choose a different name.`;
        return;
      }
      if (await this.persistAlerts(this.alerts.concat(goal))) {
        this.editing_alert = {};
      }
    },
    deleteAlert: async function (name) {
      await this.persistAlerts(this.alerts.filter(a => a.name !== name));
    },

    // Save the given goals, keeping the shown list and storage in step. Returns
    // whether the write succeeded; on failure the previous list is restored so
    // the view never implies a failed write was durable.
    persistAlerts: async function (alerts) {
      if (this.saving) return false;
      const previous = this.alerts;
      const previousStored = this.settingsStore.alerts;
      this.saving = true;
      this.alerts = alerts;
      try {
        await this.settingsStore.update({ alerts });
        this.error = '';
        return true;
      } catch (e) {
        console.error(e);
        this.alerts = previous;
        // update() patches the store before persisting; roll back that state
        // too, so remounts and unrelated settings saves cannot revive it.
        this.settingsStore.$patch({ alerts: previousStored });
        this.error = 'Failed to save alert goals. Please try again.';
        return false;
      } finally {
        this.saving = false;
      }
    },

    toggleAutoRefresh: function () {
      if (!this.autorefresh || this.running_interval) {
        console.log('Stopping autorefresh');
        clearInterval(this.running_interval);
        this.autorefresh = false;
        this.running_interval = null;
      } else {
        console.log('Starting autorefresh');
        this.autorefresh = true;
        this.running_interval = setInterval(this.check, 10000);
      }
    },

    onHostChange: async function (hostname) {
      this.hostname = hostname;
      this.host_changes++;
      // The times shown belong to the previous device.
      this.alert_times = [];
      this.last_updated = null;
      this.error = '';
      await this.check();
    },

    // Check current time of alert goals
    check: async function () {
      const host_changes = this.host_changes;
      let query = canonicalEvents({
        ...this.bucketsStore.desktopCategoryBucketIds(this.hostname),
        filter_afk: this.filter_afk,
        categories: useCategoryStore().classes_for_query,
        filter_categories: null, // classes.map(c => c[0]),
      });
      query += '; RETURN = events;';

      const query_array = querystr_to_array(query);

      // Query from the start of the current activity day through now. The
      // activity day respects the user's startOfDay setting (default 04:00),
      // so before that boundary we are still on the previous calendar day.
      // `now` is captured once so the interval stays consistent even if the
      // query straddles the boundary.
      // Build today's boundary on the calendar, rather than subtracting the
      // offset as elapsed time, which picks the wrong day around DST changes.
      const now = moment();
      let start = moment(get_day_start_with_offset(moment(now).startOf('day')));
      if (start.isAfter(now)) {
        start = moment(get_day_start_with_offset(moment(now).startOf('day').subtract(1, 'day')));
      }
      const timeperiods = [start.format() + '/' + now.format()];

      try {
        this.status = 'searching';
        const data = await this.$aw.query(timeperiods, query_array);
        // Another device was chosen while this query ran.
        if (host_changes !== this.host_changes) return;
        this.events = data[0];
        this.error = '';
      } catch (e) {
        console.error(e);
        if (host_changes !== this.host_changes) return;
        this.error = e?.response?.data?.message || e?.message || this.$t('common.requestFailed');
        return;
      } finally {
        this.status = null;
      }

      // JSON keys preserve segment boundaries, including commas inside names.
      const categorized = this.events.filter(e => Array.isArray(e.data.$category));
      const grouped = _.groupBy(categorized, e => JSON.stringify(e.data.$category));
      this.alert_times = Object.values(grouped).map(events => ({
        category: events[0].data.$category,
        duration: _.sumBy(events, 'duration'),
      }));

      this.last_updated = new Date();
    },
  },
};
</script>
