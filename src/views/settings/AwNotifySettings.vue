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
      @click="load"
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
  AwNotifyAlert,
  AwNotifyConfig,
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

export default {
  name: 'AwNotifySettings',
  data() {
    return {
      enabled: false,
      alerts: [] as AlertRow[],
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
  },
  async mounted() {
    await this.load();
  },
  methods: {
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
        this.notificationSwitches = this.withNotificationDefaults(config);
        this.httpPort = String(config.http_port ?? 0);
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
    // NotificationConfig::default() in aw-notify-rs/src/main.rs. These desktop
    // options are enabled unless explicitly disabled; port 0 disables HTTP.
    withNotificationDefaults(config: AwNotifyConfig): AwNotifyConfig {
      return {
        hourly_checkins: true,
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
      this.alerts = this.defaultAlerts();
    },
    async save() {
      if (this.loadFailed) {
        // Keep the load error visible; there is nothing safe to save.
        return;
      }
      this.error = '';
      this.success = false;
      // Spread config first to preserve unknown future fields.
      const payload: AwNotifyConfig = { ...this.config, enabled: this.enabled };
      // When disabling, skip form validation and leave the last-saved alerts as they
      // are, so a pending invalid edit in a hidden field cannot block the toggle. If
      // none were saved, none are written and aw-notify keeps its built-in alerts.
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
        await client.req.post(`/0/settings/${SETTINGS_KEY}`, payload, {
          headers: { 'Content-Type': 'application/json' },
        });
        // Keep this.config in sync so a subsequent disabled save uses the
        // latest saved alerts, not the stale snapshot from page load.
        this.config = payload;
        this.success = true;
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
