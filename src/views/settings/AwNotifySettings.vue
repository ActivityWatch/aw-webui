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

    template(v-if="enabled")
      p.text-muted.small.mb-3
        | {{ $t('settings.notifications.alertsHelp') }}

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
import {
  AW_NOTIFY_BUCKET_PREFIX,
  AwNotifyAlert,
  AwNotifyConfig,
  AwNotifyLiveness,
  awNotifyLiveness,
  parseAwNotifyConfig,
  parseThresholds,
} from '~/util/aw-notify';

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

// aw-notify-rs heartbeats every few seconds; poll often enough that starting or
// stopping it (e.g. from the tray) shows up without a page reload.
const LIVENESS_POLL_MS = 15_000;

export default {
  name: 'AwNotifySettings',
  data() {
    return {
      enabled: false,
      alerts: [] as AlertRow[],
      config: {} as AwNotifyConfig,
      loading: false,
      // Set when the saved config could not be read: the form then holds empty
      // defaults, and saving it would overwrite the stored alerts.
      loadFailed: false,
      saving: false,
      error: '',
      success: false,
      liveness: null as AwNotifyLiveness | null,
      // Set when this session enabled notifications. Heartbeats older than
      // this belong to a previous run: the bucket outlives the daemon, so they
      // are not evidence that the daemon we just started has failed.
      livenessSince: null as Date | null,
      livenessRequest: 0,
      livenessInFlight: false,
      livenessTimer: null as ReturnType<typeof setInterval> | null,
      destroyed: false,
      goalOptions: [
        { text: this.$t('settings.notifications.goalWarning'), value: false },
        { text: this.$t('settings.notifications.goalReached'), value: true },
      ],
    };
  },
  computed: {
    livenessClass(): string {
      return this.liveness === 'running' ? 'text-success' : 'text-muted';
    },
  },
  async mounted() {
    await this.load();
    await this.refreshLiveness();
    this.syncLivenessPolling();
  },
  beforeDestroy() {
    this.destroyed = true;
    this.stopLivenessPolling();
  },
  methods: {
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
          this.liveness = awNotifyLiveness(latest, requestedAt, this.livenessSince ?? undefined);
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
        const resp = await client.req.get(`/0/settings/${SETTINGS_KEY}`);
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
        this.enabled = config.enabled ?? false;
        this.alerts = config.alerts?.map(dtoToRow) ?? this.defaultAlerts();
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
    useDefaults() {
      this.config = {};
      this.enabled = false;
      this.alerts = this.defaultAlerts();
    },
    async save() {
      if (this.loadFailed) {
        // Keep the load error visible; there is nothing safe to save.
        return;
      }
      this.error = '';
      this.success = false;
      // Spread config first to preserve unknown keys (e.g. http_port, future fields).
      const payload: AwNotifyConfig = { ...this.config, enabled: this.enabled };
      // When disabling, skip form validation and leave the last-saved alerts as they
      // are, so a pending invalid edit in a hidden field cannot block the toggle. If
      // none were saved, none are written and aw-notify keeps its built-in alerts.
      if (this.enabled) {
        if (this.alerts.some(row => parseThresholds(row.thresholdStr) === null)) {
          this.error = 'Thresholds must be comma-separated positive whole minutes.';
          return;
        }
        payload.alerts = this.alerts.map(rowToDto);
      }
      this.saving = true;
      try {
        const client = getClient();
        const wasEnabled = this.config.enabled ?? false;
        const enablingAt = new Date();
        await client.req.post(`/0/settings/${SETTINGS_KEY}`, payload, {
          headers: { 'Content-Type': 'application/json' },
        });
        // Keep this.config in sync so a subsequent disabled save uses the
        // latest saved alerts, not the stale snapshot from page load.
        this.config = payload;
        if (this.enabled && !wasEnabled) {
          // Heartbeats in the bucket predate this enable; ignore them until
          // the daemon we just started reports for the first time.
          this.livenessSince = enablingAt;
        } else if (!this.enabled) {
          this.livenessSince = null;
        }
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
    addAlert() {
      this.alerts.push({
        label: '',
        category: 'All',
        thresholdStr: '60, 120',
        positive: false,
      });
    },
    removeAlert(idx: number) {
      this.alerts.splice(idx, 1);
    },
    // Mirrors NotificationConfig::default() in aw-notify (src/main.rs), which is what
    // actually fires while the setting has no `alerts` key. Keep the two in sync:
    // test/unit/AwNotifySettings.test.ts pins this list.
    defaultAlerts(): AlertRow[] {
      return [
        { label: 'All', category: 'All', thresholdStr: '60, 120, 240, 360, 480', positive: false },
        {
          label: '🐦 Social Media',
          category: 'Media > Social Media',
          thresholdStr: '15, 30, 60',
          positive: false,
        },
        { label: '📺 Media', category: 'Media', thresholdStr: '30, 60, 120, 240', positive: false },
        {
          label: '💼 Work',
          category: 'Work',
          thresholdStr: '15, 30, 60, 120, 240',
          positive: true,
        },
      ];
    },
  },
};
</script>
