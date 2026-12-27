<template lang="pug">
div
  div.d-flex.justify-content-between.align-items-center.mb-3
    div
      h5.mb-1 {{ $t('settings.notifications.activityTitle') }}
      small.text-muted {{ $t('settings.notifications.activityHelp') }}
    b-btn(@click="save" size="sm" variant="primary" :disabled="saving || loading || loadFailed")
      | {{ saving ? $t('settings.notifications.saving') : $t('common.save') }}

  b-alert(v-if="error" show variant="danger")
    | {{ error }}
    b-btn.ml-2(
      v-if="loadFailed"
      size="sm"
      variant="outline-danger"
      :disabled="loading"
      @click="retryLoad"
    ) {{ $t('common.retry') }}
  b-alert(v-if="success" show variant="success" dismissible @dismissed="success = false") {{ $t('settings.notifications.saved') }}

  div(v-if="loading")
    b-spinner(small) {{ $t('common.loading') }}

  //- Hidden after a failed load: edits there could not be saved, and a
  //- successful Retry would replace them.
  div(v-else-if="!loadFailed")
    b-form-group.mb-3
      b-form-checkbox(v-model="enabled" switch)
        | {{ $t('extraViews.notifications.enabled') }}
        small.text-muted.ml-2 {{ $t('extraViews.notifications.enabledHelp') }}
      p.small.mb-0.mt-1(v-if="config.enabled && liveness" :class="livenessClass" data-test="aw-notify-liveness")
        | {{ $t(`settings.notifications.liveness${liveness[0].toUpperCase()}${liveness.slice(1)}`) }}

    b-alert(:show="usesModuleConfig" variant="info" data-test="aw-notify-module-config")
      | {{ $t('settings.notifications.moduleConfig') }}

    template(v-if="enabled")
      b-form-group(:label="$t('settings.notifications.desktopOptions')")
        small.d-block.text-muted.mb-2 {{ $t('settings.notifications.desktopOptionsHelp') }}
        b-form-checkbox(
          v-for="option in notificationOptions"
          :key="option.key"
          v-model="notificationSwitches[option.key]"
          :data-testid="option.key"
          switch
        ) {{ $t(option.label) }}
      b-form-group(
        :label="$t('settings.notifications.httpPort')"
        label-for="aw-notify-http-port"
        :description="$t('settings.notifications.httpPortHelp')"
      )
        b-form-input#aw-notify-http-port(
          v-model="httpPort"
          data-testid="http_port"
          type="text"
          inputmode="numeric"
          :state="validHttpPort ? null : false"
          :aria-invalid="!validHttpPort"
          class="w-auto"
        )
        b-form-invalid-feedback {{ $t('settings.notifications.httpPortInvalid') }}
      p.text-muted.small.mb-3 {{ $t('settings.notifications.restartHelp') }}
      p.text-muted.small.mb-3
        | {{ $t('settings.notifications.alertsHelp') }}

      p.text-muted.small(v-if="suggested && alerts.length") {{ $t('settings.notifications.suggested') }}

      div(v-if="alerts.length === 0")
        p.text-muted.font-italic {{ $t('settings.notifications.noAlerts') }}

      b-card.mb-2(v-for="(alert, idx) in alerts" :key="idx")
        div.d-flex.align-items-start
          div.flex-grow-1
            b-form-group(:label="$t('settings.notifications.label')" label-cols-sm="3" label-size="sm")
              b-input(v-model="alert.label" size="sm" :placeholder="$t('settings.notifications.labelPlaceholder')")
            b-form-group(:label="$t('settings.notifications.category')" label-cols-sm="3" label-size="sm")
              b-input(
                v-model="alert.category"
                size="sm"
                :placeholder="$t('settings.notifications.all')"
              )
              small.form-text.text-muted
                | {{ $t('settings.notifications.categoryHelp') }}
              small.form-text.text-warning(v-if="!categoryExists(alert.category)")
                | {{ $t('settings.notifications.categoryMissing', { category: alert.category }) }}
            b-form-group(
              :label="$t('settings.notifications.thresholds')"
              label-cols-sm="3"
              label-size="sm"
              :invalid-feedback="thresholdError(alert.thresholdStr)"
              :state="thresholdState(alert.thresholdStr)"
            )
              b-input(
                v-model="alert.thresholdStr"
                size="sm"
                :placeholder="$t('settings.notifications.thresholdsPlaceholder')"
                :state="thresholdState(alert.thresholdStr)"
              )
              small.form-text.text-muted {{ $t('settings.notifications.thresholdsHelp') }}
            b-form-group(:label="$t('settings.notifications.type')" label-cols-sm="3" label-size="sm")
              b-form-radio-group(v-model="alert.positive" :options="goalOptions" size="sm")
          b-btn.ml-2(@click="removeAlert(idx)" variant="outline-danger" size="sm" :title="$t('settings.notifications.removeAlert')")
            icon(name="trash")

      b-btn.mt-1(@click="addAlert" variant="outline-secondary" size="sm")
        icon(name="plus")
        |  {{ $t('settings.notifications.addAlert') }}
</template>

<script lang="ts">
import 'vue-awesome/icons/plus';
import 'vue-awesome/icons/trash';

import { getClient } from '~/util/awclient';
import { useCategoryStore } from '~/stores/categories';
import {
  AW_NOTIFY_BUCKET_PREFIX,
  AwNotifyAlert,
  AwNotifyConfig,
  AwNotifyLiveness,
  awNotifyLiveness,
  parseAwNotifyConfig,
  parseThresholds,
} from '~/util/aw-notify';
import { moveNotifyCategory, onNotifyCategoriesMoved, RenameStep } from '~/util/categoryRenames';

const SETTINGS_KEY = 'aw-notify';

interface AlertRow {
  label: string;
  category: string;
  thresholdStr: string;
  positive: boolean;
}

function dtoToRow(dto: AwNotifyAlert): AlertRow {
  return {
    label: dto.label ?? '',
    category: dto.category,
    thresholdStr: dto.thresholds_minutes.join(', '),
    positive: dto.positive,
  };
}

function rowToDto(row: AlertRow): AwNotifyAlert {
  const thresholds = parseThresholds(row.thresholdStr);
  if (!thresholds) {
    throw new Error('Thresholds must be comma-separated positive whole minutes.');
  }
  return {
    label: row.label.trim() || null,
    category: row.category.trim() || 'All',
    thresholds_minutes: thresholds,
    positive: row.positive,
  };
}

function moveCategories<T extends { category: string }>(alerts: T[], steps: RenameStep[]): T[] {
  return alerts.map(a => ({ ...a, category: moveNotifyCategory(a.category.trim(), steps) }));
}

// aw-notify-rs heartbeats every few seconds; poll often enough that starting or
// stopping it (e.g. from the tray) shows up without a page reload.
const LIVENESS_POLL_MS = 15_000;

export default {
  name: 'AwNotifySettings',
  data() {
    return {
      enabled: false,
      alerts: [] as AlertRow[],
      suggested: false,
      categoryStore: useCategoryStore(),
      config: {} as AwNotifyConfig,
      notificationSwitches: {} as AwNotifyConfig,
      httpPort: '0',
      notificationOptions: [
        { key: 'hourly_checkins', label: 'settings.notifications.hourly_checkins' },
        { key: 'new_day_greetings', label: 'settings.notifications.new_day_greetings' },
        { key: 'server_monitoring', label: 'settings.notifications.server_monitoring' },
        { key: 'productivity_score', label: 'settings.notifications.productivity_score' },
      ],
      loading: false,
      // Set when the saved config could not be read: the form then holds empty
      // defaults, and saving it would overwrite the stored alerts.
      loadFailed: false,
      saving: false,
      error: '',
      success: false,
      liveness: null as AwNotifyLiveness | null,
      livenessRequest: 0,
      livenessInFlight: false,
      livenessTimer: null as ReturnType<typeof setInterval> | null,
      destroyed: false,
      stopFollowingRenames: null as (() => void) | null,
      // Every step received, so a request can tell what arrived while it was under way.
      renameSteps: [] as RenameStep[],
      goalOptions: [
        { text: this.$t('settings.notifications.goalWarning'), value: false },
        { text: this.$t('settings.notifications.goalReached'), value: true },
      ],
    };
  },
  computed: {
    validHttpPort(): boolean {
      return /^\d+$/.test(this.httpPort) && Number(this.httpPort) <= 65535;
    },
    // The tray toggle stores only `enabled`. aw-notify takes what is missing from its own
    // config file, which this page cannot read, so the form may not show what is active.
    usesModuleConfig(): boolean {
      // Judge the form, not the saved flag: turning notifications on from a saved
      // `{ enabled: false }` must warn before Save replaces the daemon's own reminders.
      if (!this.enabled) return false;
      const keys = ['alerts'];
      // The other options, and the HTTP port, are for the desktop module only.
      if (!this.$isAndroid) {
        keys.push(...this.notificationOptions.map(option => option.key), 'http_port');
      }
      return keys.some(key => this.config[key] === undefined);
    },
    livenessClass(): string {
      return this.liveness === 'running' ? 'text-success' : 'text-muted';
    },
  },
  async mounted() {
    this.categoryStore.load();
    this.stopFollowingRenames = onNotifyCategoriesMoved(this.followRenames);
    await this.load();
    await this.refreshLiveness();
    this.syncLivenessPolling();
  },
  beforeDestroy() {
    this.destroyed = true;
    this.stopFollowingRenames?.();
    this.stopLivenessPolling();
  },
  methods: {
    // The stored alerts were moved along with renamed categories: do the same here, so
    // that the next save keeps the new names. Other edits in the form stay as they are.
    followRenames(steps: RenameStep[]) {
      this.renameSteps.push(...steps);
      this.alerts = moveCategories(this.alerts, steps);
      // Saving while notifications are off writes these back.
      if (this.config.alerts) {
        this.config = { ...this.config, alerts: moveCategories(this.config.alerts, steps) };
      }
    },
    // Poll only while the saved config is enabled (the status line is hidden
    // otherwise). mounted() is async, so guard against starting a timer after
    // the component was destroyed mid-load.
    syncLivenessPolling() {
      this.stopLivenessPolling();
      if (this.destroyed || this.$isAndroid || !this.config.enabled) return;
      this.livenessTimer = setInterval(() => this.refreshLiveness(), LIVENESS_POLL_MS);
    },
    stopLivenessPolling() {
      if (this.livenessTimer !== null) {
        clearInterval(this.livenessTimer);
        this.livenessTimer = null;
      }
    },
    async refreshLiveness(opts: { preempt?: boolean } = {}) {
      // On Android the app posts notifications itself; there is no aw-notify
      // heartbeat to read.
      if (this.$isAndroid) return;
      // Poll ticks skip while a read is in flight. Otherwise a 15 s interval
      // overlapping a 15–30 s getBuckets/getEvents pair increments
      // livenessRequest forever and every completion is discarded, so the
      // status line freezes. Save still preempts: it must replace an in-flight
      // poll, and the request number still drops the older result.
      if (this.livenessInFlight && !opts.preempt) return;
      this.livenessInFlight = true;
      const request = ++this.livenessRequest;
      // Classify against the moment the read started, not when the responses
      // arrive: a slow bucket/event read must not age a fresh heartbeat into
      // "stopped" on the way back.
      const requestedAt = new Date();
      // Best effort: liveness is informational and must never block the form.
      try {
        const client = getClient();
        const ids = Object.keys(await client.getBuckets()).filter(id =>
          id.startsWith(AW_NOTIFY_BUCKET_PREFIX)
        );
        const latest = await Promise.all(
          ids.map(async id => (await client.getEvents(id, { limit: 1 }))[0] ?? null)
        );
        if (!this.destroyed && request === this.livenessRequest) {
          this.liveness = awNotifyLiveness(latest, requestedAt);
        }
      } catch (e) {
        if (!this.destroyed && request === this.livenessRequest) {
          console.warn('Could not determine aw-notify liveness:', e);
          this.liveness = null;
        }
      } finally {
        if (request === this.livenessRequest) {
          this.livenessInFlight = false;
        }
      }
    },
    async retryLoad() {
      // mounted() is the only other path that follows load() with a liveness
      // refresh and poll. Retry after a failed GET must do the same, or an
      // enabled config recovered here never starts the 15 s timer.
      await this.load();
      if (this.destroyed || this.loadFailed) return;
      await this.refreshLiveness();
      this.syncLivenessPolling();
    },
    async load() {
      this.loading = true;
      this.loadFailed = false;
      this.error = '';
      try {
        const client = getClient();
        let resp: any;
        let seen: number;
        do {
          // Read again after a rename: this answer may be from before it.
          seen = this.renameSteps.length;
          resp = await client.req.get(`/0/settings/${SETTINGS_KEY}`);
        } while (this.renameSteps.length > seen);
        // aw-server-rust answers 200 with an empty body (null) for a key that was
        // never set, rather than 404; treat both the same.
        if (resp.data === null || resp.data === undefined || resp.data === '') {
          this.useDefaults();
          return;
        }
        const config = parseAwNotifyConfig(resp.data);
        if (!config) {
          throw new Error('The saved aw-notify setting has an unsupported format.');
        }
        this.config = config;
        this.notificationSwitches = this.withNotificationDefaults(config);
        this.httpPort = String(config.http_port ?? 0);
        this.enabled = config.enabled ?? false;
        this.alerts = (config.alerts ?? []).map(dtoToRow);
        this.suggested = config.alerts === undefined;
        if (this.suggested) this.addAlert();
      } catch (e: any) {
        if (e?.response?.status === 404) {
          this.useDefaults();
        } else {
          this.loadFailed = true;
          this.error = this.$t('settings.notifications.loadFailed', { error: e?.message ?? e });
        }
      } finally {
        this.loading = false;
      }
    },
    // NotificationConfig::default() in aw-notify-rs/src/main.rs; port 0 disables HTTP.
    withNotificationDefaults(config: AwNotifyConfig): AwNotifyConfig {
      return {
        hourly_checkins: false,
        new_day_greetings: true,
        server_monitoring: true,
        productivity_score: true,
        ...config,
      };
    },
    useDefaults() {
      this.config = {};
      this.notificationSwitches = this.withNotificationDefaults({});
      this.httpPort = '0';
      this.enabled = false;
      this.alerts = [];
      this.addAlert();
      this.suggested = true;
    },
    async save() {
      if (this.loadFailed) {
        // Keep the load error visible; there is nothing safe to save.
        return;
      }
      this.error = '';
      this.success = false;
      // Spread config first to preserve unknown future fields.
      let payload: AwNotifyConfig = { ...this.config, enabled: this.enabled };
      // When disabling, skip form validation and leave the last-saved alerts as they
      // are, so a pending invalid edit in a hidden field cannot block the toggle. If
      // none were saved, none are written and aw-notify keeps using its own config file.
      if (this.enabled) {
        if (!this.validHttpPort) {
          this.error = this.$t('settings.notifications.httpPortInvalid');
          return;
        }
        for (const option of this.notificationOptions) {
          payload[option.key] = this.notificationSwitches[option.key];
        }
        payload.http_port = Number(this.httpPort);
        if (this.alerts.some(row => parseThresholds(row.thresholdStr) === null)) {
          this.error = 'Thresholds must be comma-separated positive whole minutes.';
          return;
        }
        payload.alerts = this.alerts.map(rowToDto);
      }
      this.saving = true;
      try {
        const client = getClient();
        let missed: RenameStep[];
        do {
          const seen = this.renameSteps.length;
          await client.req.post(`/0/settings/${SETTINGS_KEY}`, payload, {
            headers: { 'Content-Type': 'application/json' },
          });
          // This write may have undone a rename that was stored meanwhile: write it again.
          missed = this.renameSteps.slice(seen);
          if (payload.alerts) {
            payload = { ...payload, alerts: moveCategories(payload.alerts, missed) };
          }
        } while (missed.length > 0);
        // The line was hidden until now, so its last reading may be old: show
        // nothing until the refresh below answers.
        if (!this.config.enabled) this.liveness = null;
        // Keep this.config in sync so a subsequent disabled save uses the
        // latest saved alerts, not the stale snapshot from page load.
        this.config = payload;
        if (payload.alerts !== undefined) this.suggested = false;
        this.success = true;
        this.syncLivenessPolling();
        void this.refreshLiveness({ preempt: true });
      } catch (e: any) {
        this.error = `Failed to save settings: ${e?.message ?? e}`;
      } finally {
        this.saving = false;
      }
    },
    thresholdError(value: string): string {
      return parseThresholds(value) === null ? 'Use comma-separated positive whole minutes.' : '';
    },
    thresholdState(value: string): boolean | null {
      return parseThresholds(value) === null ? false : null;
    },
    categoryExists(category: string): boolean {
      category = category.trim() || 'All';
      if (category === 'All') return true;
      return this.categoryStore.classes_for_query.some(([path]) => {
        const name = path.join(' > ');
        return name === category || name.startsWith(`${category} > `);
      });
    },
    addAlert() {
      this.alerts.push({
        label: '',
        // One daily limit for one category; the user picks both.
        category: 'Media',
        thresholdStr: '45',
        positive: false,
      });
    },
    removeAlert(idx: number) {
      this.alerts.splice(idx, 1);
    },
  },
};
</script>
