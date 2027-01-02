<template lang="pug">
div
  h3
    | {{ $t('buckets.title') }}
    button#buckets-help.btn.btn-link.p-0.ml-2.text-muted(type="button" :aria-label="$t('common.moreInformation')")
      icon(name="question-circle")
  b-popover(target="buckets-help" triggers="hover focus click blur" placement="bottom")
    | {{ $t('buckets.intro') }}
    p.mb-0.mt-2
      a(href="https://docs.activitywatch.net/en/latest/buckets-and-events.html" target="_blank" rel="noopener") {{ $t('home.documentation') }}

  b-card.bucket-card.mb-3(
    v-for="device in bucketsStore.bucketsByDevice",
    :key="device.hostname || device.device_id",
    :class="{'bucket-card--unknown': device.hostname === 'unknown'}"
  )
    div.d-flex.justify-content-between.align-items-start.mb-2
      div.d-flex.align-items-center
        icon.mr-2.text-muted(v-if="device.hostname === 'unknown'" name="question" scale="1.2")
        icon.mr-2.text-secondary(v-else-if="bucketsStore.available(device.hostname).android" name="mobile" scale="1.2")
        icon.mr-2.text-secondary(v-else name="desktop" scale="1.2")
        div
          span.font-weight-bold {{ device.hostname }}
          b-badge.ml-2(v-if="serverStore.info && serverStore.info.hostname == device.hostname" variant="info") {{ $t('buckets.thisDevice') }}
          div.small.text-muted(v-if="device.device_id && device.hostname !== device.device_id")
            | {{ $t('ui.buckets.id') }}: {{ device.device_id }}
          div.small(v-if="deviceHasEvents(device)")
            span.text-muted {{ $t('buckets.lastUpdatedInline') }}&nbsp;
            time(:class="{'text-success': isRecent(device.last_updated)}",
                 :datetime="device.last_updated",
                 :title="device.last_updated")
              | {{ device.last_updated | friendlytime }}
          div.small.text-muted(v-else)
            | {{ $t('buckets.noEventsYet') }}
      b-dropdown.kebab-dropdown(
        size="sm",
        variant="outline-secondary",
        toggle-class="border-0",
        no-caret,
        right,
        boundary="window",
        :title="$t('buckets.moreActionsFor', { hostname: device.hostname })",
        :aria-label="$t('buckets.moreActionsFor', { hostname: device.hostname })"
      )
        template(v-slot:button-content)
          icon(name="ellipsis-v")
        b-dropdown-item-button(
          @click="openDeleteHostModal(device)",
          button-class="text-danger",
          :title="$t('buckets.deleteAllTitle', { count: device.buckets.length, hostname: device.hostname })"
        )
          icon.mr-1(name="trash")
          | {{ $t('buckets.deleteAllForHost') }}

    //- A list rather than a table: the name opens the bucket, the timestamp
    //- takes only the width it needs, and per-bucket actions live in the kebab.
    ul.list-unstyled.mb-0.bucket-list
      li.bucket-row(v-for="bucket in sortedBuckets(device)", :key="bucket.id")
        router-link.bucket-link(:to="'/buckets/' + bucket.id", :title="$t('buckets.openBucket') + ': ' + bucket.id")
          small.text-monospace.bucket-id {{ bucket.id }}
          time.small.bucket-updated(v-if="bucketHasEvents(bucket)",
                                   :class="{'text-success': isRecent(bucket.last_updated)}",
                                   :datetime="bucket.last_updated",
                                   :title="bucket.last_updated")
            span.d-md-none {{ compactRelativeTime(bucket.last_updated, true) }}
            span.d-none.d-md-inline {{ compactRelativeTime(bucket.last_updated) }}
          small.text-muted.bucket-updated(v-else) {{ $t('buckets.noEvents') }}
        b-dropdown.kebab-dropdown(variant="outline-secondary", toggle-class="border-0", size="sm", right, no-caret, boundary="window", :title="$t('common.more')")
          template(v-slot:button-content)
            icon(name="ellipsis-v")
          b-dropdown-item(@click="open_export(bucket.id)", :title="$t('buckets.exportBucket')")
            icon.mr-1(name="download")
            | {{ $t('buckets.exportBucket') }}
          b-dropdown-divider
          b-dropdown-item-button(@click="openDeleteBucketModal(bucket.id)", :title="$t('buckets.deleteBucket')", button-class="text-danger")
            icon.mr-1(name="trash")
            | {{ $t('buckets.deleteBucket') }}

    div(v-for="msg in runChecks(device)" :key="msg")
      b-alert.mt-2.mb-0.py-1.px-2.small(show variant="warning")
        icon(name="exclamation-triangle")
        | &nbsp;
        | {{ msg }}

  b-modal(id="delete-modal", :title="$t('buckets.deleteBucketTitle')", centered, hide-footer)
    | {{ $t('buckets.deleteConfirm', { id: delete_bucket_selected }) }}
    br
    br
    b {{ $t('buckets.deletePermanent') }}
    hr
    div.float-right
      b-button.mx-2(@click="$root.$emit('bv::hide::modal','delete-modal')")
        | {{ $t('common.cancel') }}
      b-button(@click="deleteBucket(delete_bucket_selected)", variant="danger")
        | {{ $t('common.confirm') }}

  b-modal(id="delete-host-modal", :title="deleteHostModalTitle", centered, hide-footer, @hidden="delete_host_selected = null; delete_host_error = null")
    template(v-if="delete_host_selected")
      | {{ $t('buckets.deleteHostConfirmPrefix') }}
      |
      b {{ $t('buckets.deleteHostConfirmCount', { count: delete_host_selected.bucketCount }) }}
      |
      | {{ $t('buckets.deleteHostConfirmSuffix', { hostname: delete_host_selected.hostname }) }}
      br
      br
      b {{ $t('buckets.deletePermanent') }}
      div.small.text-muted.mt-2(style="max-height: 200px; overflow-y: auto;")
        | {{ $t('buckets.bucketsToDelete') }}
        ul.mb-0
          li(v-for="bucketId in delete_host_selected.bucketIds", :key="bucketId")
            code {{ bucketId }}
      b-alert.mt-2(v-if="delete_host_error" show variant="danger")
        | {{ delete_host_error }}
      hr
      div.float-right
        b-button.mx-2(@click="$root.$emit('bv::hide::modal','delete-host-modal')")
          | {{ $t('common.cancel') }}
        b-button(@click="deleteBucketsForSelectedHost()",
                 :disabled="deleting_host",
                 variant="danger")
          template(v-if="deleting_host")
            | {{ $t('buckets.deleting') }}
          template(v-else)
            | {{ $t('common.confirm') }}

  h4.mt-4 {{ $t('buckets.importExportTitle') }}

  b-card-group.deck
    b-card(:header="$t('buckets.importBuckets')")
      b-alert(v-if="import_success" show variant="success" dismissible @dismissed="import_success = false")
        | {{ $t('buckets.importSuccess') }}
      b-alert(v-if="import_error" show variant="danger" dismissible @dismissed="import_error = null")
        | {{ import_error }}
      b-form-file(:value="import_file"
                  @input="onImportFile"
                  :placeholder="$t('buckets.importPlaceholder')"
                  :drop-placeholder="$t('buckets.importDrop')")
      div.mt-2(v-if="import_file")
        b-spinner.mr-2(small)
        small.text-muted {{ $t('buckets.importing') }}
      small.d-block.mt-2.text-muted
        | {{ $t('buckets.importHelpNew') }}
    b-card(:header="$t('buckets.exportBuckets')")
      p.small.text-muted {{ $t('buckets.exportHelp') }}
      b-button(@click="open_export(null)",
               :title="$t('buckets.exportAll')",
               :disabled="exporting",
               variant="outline-secondary")
        b-spinner.mr-1(v-if="exporting", small)
        icon.mr-1(v-else, name="download")
        | {{ exporting ? $t('buckets.exporting') : $t('buckets.exportAll') }}
      b-alert.mt-2(v-if="export_error", variant="danger", show, dismissible, @dismissed="export_error = null")
        | {{ export_error }}

  aw-export-dialog(:visible="export_dialog_open", :bucket-id="export_bucket",
                   :initial-from="dialog_range.from", :initial-to="dialog_range.to",
                   :initial-from-time="dialog_range.fromTime", :initial-to-time="dialog_range.toTime",
                   @export="run_export", @close="export_dialog_open = false")

  hr

  b-alert(show)
    | {{ $t('buckets.moreWatchers') }} #[a(href="https://docs.activitywatch.net/en/latest/watchers.html") {{ $t('buckets.docsLink') }}].

  aw-devonly(:reason="$t('ui.devOnly.bucketTools')")
    h4.p-2 {{ $t('buckets.tools') }}

    hr

    aw-bucket-validate.p-2

    hr

    aw-bucket-merge.p-2
</template>

<style lang="scss">
.bucket-card {
  .card-header,
  .card-footer {
    padding: 0.5em 0.75em 0.5em 0.75em;
  }

  .card-body {
    padding: 0.5em;
  }
}
</style>

<style scoped lang="scss">
.bucket-card {
  margin-bottom: 1em;
}

// No `opacity` here: opacity < 1 makes the card a stacking context, which
// traps its dropdown menus underneath the cards below it.
.bucket-card--unknown {
  background: #fbfbfb;
}

.bucket-row {
  display: flex;
  align-items: center;
  border-top: 1px solid #dee2e6;
}

.bucket-row:hover {
  background: rgba(0, 0, 0, 0.04);
}

.bucket-link {
  display: flex;
  flex: 1 1 auto;
  align-items: baseline;
  min-width: 0;
  padding: 0.4rem 0.3rem;
  color: inherit;
}

.bucket-link:hover {
  text-decoration: none;
}

.bucket-link:hover .bucket-id {
  text-decoration: underline;
}

.bucket-id {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bucket-updated {
  flex: none;
  margin-left: 0.75rem;
  white-space: nowrap;
}

::v-deep .kebab-dropdown > .btn {
  color: #6c757d;
  background: transparent;
}

::v-deep .kebab-dropdown > .btn:hover,
::v-deep .kebab-dropdown > .btn:focus,
::v-deep .kebab-dropdown.show > .btn {
  background: #f0f1f3;
  color: #212529;
}

.bucket-last-updated {
  color: #666;
}
</style>

<script lang="ts">
import 'vue-awesome/icons/trash';
import 'vue-awesome/icons/download';
import 'vue-awesome/icons/folder-open';
import 'vue-awesome/icons/desktop';
import 'vue-awesome/icons/mobile';
import 'vue-awesome/icons/question';
import 'vue-awesome/icons/question-circle';
import 'vue-awesome/icons/exclamation-triangle';
import 'vue-awesome/icons/ellipsis-v';

import _ from 'lodash';
import moment from 'moment';

import { useServerStore } from '~/stores/server';
import { useBucketsStore } from '~/stores/buckets';
import { getStoredApiToken } from '~/util/awclient';
import {
  androidExportFromUrl,
  exportErrorMessage,
  downloadBlob,
  ExportRange,
  exportRangeQuery,
  exportRangeSuffix,
} from '~/util/export';
import ExportDialog from '~/components/ExportDialog.vue';
import { compact_relative_time } from '~/util/time';

// NOTE: keep this out of the component's `methods`. The global
// `asyncErrorCapturedMixin` wraps every async method so that its rejection is
// reported to the global `ErrorBoundary` and the *returned* promise resolves.
// A wrapped `importBuckets` would therefore never reject inside the
// `onImportFile` handler below, and a failed import would still set
// `import_success = true` (showing a success alert next to the error).
async function importBuckets(aw, importFile) {
  const formData = new FormData();
  formData.append('buckets.json', importFile);
  const headers = { 'Content-Type': 'multipart/form-data' };
  return aw.req.post('/0/import', formData, { headers });
}

// Like importBuckets, keep rejection observable by the caller's local catch.
async function reconcileHostDeletion(vm, selection) {
  if (!selection.reconcileIds.length) return;
  // ID-only DELETE acknowledgements cannot identify the incarnation removed.
  await vm.bucketsStore.loadBuckets();
  selection.bucketIds = selection.bucketIds.filter(id => {
    if (!selection.reconcileIds.includes(id)) return true;
    const bucket = vm.bucketsStore.getBucket(id);
    return bucket && bucket.created?.valueOf() === selection.bucketCreated[id];
  });
  selection.bucketCount = selection.bucketIds.length;
  vm.delete_host_reconcile_ids = vm.delete_host_reconcile_ids.filter(
    id => !selection.reconcileIds.includes(id)
  );
  selection.reconcileIds = [];
}

export default {
  name: 'Buckets',
  components: {
    'aw-bucket-merge': () => import('~/components/BucketMerge.vue'),
    'aw-bucket-validate': () => import('~/components/BucketValidate.vue'),
    'aw-export-dialog': ExportDialog,
  },
  data() {
    return {
      moment,
      bucketsStore: useBucketsStore(),
      serverStore: useServerStore(),

      import_file: null,
      import_request_id: 0,
      import_error: null,
      import_success: false,
      delete_bucket_selected: null,
      delete_host_selected: null,
      deleting_host: false,
      delete_host_error: null,
      delete_host_reconcile_ids: [] as string[],
      export_inflight: 0,
      export_error: null as string | null,
      // The export dialog: which bucket (null: all buckets), and the last range used
      // (local dates, and times for CSV). It is offered again for the next bucket while
      // the page stays open, but not for all buckets: a backup starts with everything.
      export_dialog_open: false,
      export_bucket: null as string | null,
      export_range: { from: '', to: '', fromTime: '', toTime: '' } as ExportRange,
    };
  },
  computed: {
    exporting() {
      return this.export_inflight > 0;
    },
    // All-buckets opens empty without wiping the last range, so closing it
    // still offers the previous dates for the next bucket.
    dialog_range(): ExportRange {
      if (this.export_bucket === null) {
        return { from: '', to: '', fromTime: '', toTime: '' };
      }
      return this.export_range;
    },
    // Every export of the page, JSON and CSV, takes the chosen range.
    export_query(): string {
      return exportRangeQuery(this.export_range);
    },
    export_suffix(): string {
      return exportRangeSuffix(this.export_range);
    },
    deleteHostModalTitle() {
      if (this.delete_host_selected) {
        return this.$t('buckets.deleteHostTitleNamed', {
          hostname: this.delete_host_selected.hostname,
        });
      }
      return this.$t('buckets.deleteHostTitle');
    },
  },
  mounted: async function () {
    await this.bucketsStore.loadBuckets();
  },
  methods: {
    async onImportFile(importFile) {
      // BFormFile emits null again when our completed selection resets it.
      // Preserve that outcome, but handle user selection/clear events immediately.
      if (importFile === this.import_file) return;
      const requestId = ++this.import_request_id;
      this.import_file = importFile;
      this.import_success = false;
      this.import_error = null;
      if (importFile == null) return;

      try {
        await importBuckets(this.$aw, importFile);
        if (requestId === this.import_request_id) {
          this.import_success = true;
        }
      } catch (err) {
        if (requestId === this.import_request_id) {
          const serverMessage = err?.response?.data?.message;
          this.import_error = serverMessage || this.$t('buckets.importFailedGeneric');
        }
      }
      // Submitted imports still finish and reconcile the catalogue even when
      // another selection owns the UI. Refresh errors keep reaching ErrorBoundary.
      try {
        await this.bucketsStore.loadBuckets();
      } finally {
        if (requestId === this.import_request_id) {
          this.import_file = null;
        }
      }
    },
    sortedBuckets: function (device) {
      return [...device.buckets].sort((a, b) => a.id.localeCompare(b.id));
    },
    compactRelativeTime: function (timestamp: string, unitOnly = false) {
      return compact_relative_time(timestamp, this.$i18n.locale, unitOnly);
    },
    isRecent: function (date) {
      return moment().diff(date) / 1000 < 120;
    },
    bucketHasEvents: function (bucket) {
      return Boolean(bucket && bucket.last_updated);
    },
    deviceHasEvents: function (device) {
      return _.some(device.buckets, b => this.bucketHasEvents(b));
    },
    runChecks: function (device) {
      const checks = [
        {
          msg: () => {
            return `Device known by several hostnames: ${device.hostnames}`;
          },
          failed: () => device.hostnames.length > 1,
        },
        {
          msg: () => {
            return `Device known by several IDs: ${device.device_ids}`;
          },
          failed: () => device.device_ids.length > 1,
        },
        {
          msg: () => {
            return `Device is a special device, unattributed to a hostname, or not assigned a device ID.`;
          },
          failed: () => _.isEqual(device.hostnames, ['unknown']),
        },
      ];
      const failedChecks = _.filter(checks, c => c.failed());
      return _.map(failedChecks, c => c.msg());
    },
    openDeleteBucketModal: function (bucketId: string) {
      this.delete_bucket_selected = bucketId;
      this.$root.$emit('bv::show::modal', 'delete-modal');
    },
    deleteBucket: async function (bucketId: string) {
      await this.bucketsStore.deleteBucket({ bucketId });
      this.$root.$emit('bv::hide::modal', 'delete-modal');
    },
    openDeleteHostModal: function (device) {
      this.delete_host_error = null;
      this.delete_host_selected = {
        hostname: device.hostname,
        bucketCount: device.buckets.length,
        bucketIds: device.buckets.map(b => b.id),
        bucketCreated: Object.fromEntries(device.buckets.map(b => [b.id, b.created?.valueOf()])),
        reconcileIds: device.buckets
          .map(b => b.id)
          .filter(id => this.delete_host_reconcile_ids.includes(id)),
      };
      this.$root.$emit('bv::show::modal', 'delete-host-modal');
    },

    deleteBucketsForSelectedHost: async function () {
      if (!this.delete_host_selected || this.deleting_host) return;
      const selection = this.delete_host_selected;
      const deletedIds = new Set<string>();
      this.deleting_host = true;
      this.delete_host_error = null;
      try {
        // A failed reconciliation is retried before any further DELETE is sent.
        if (selection.reconcileIds.length) await reconcileHostDeletion(this, selection);
        await this.bucketsStore.deleteBucketsByHost({
          bucketIds: [...selection.bucketIds],
          onDeleted: bucketId => {
            deletedIds.add(bucketId);
            // Dismissal can outlive this operation, including its final reload.
            // Retain the acknowledgement before consulting the current modal.
            if (!this.delete_host_reconcile_ids.includes(bucketId)) {
              this.delete_host_reconcile_ids.push(bucketId);
            }
            if (this.delete_host_selected !== selection) return;
            selection.bucketIds = selection.bucketIds.filter(id => id !== bucketId);
            selection.bucketCount = selection.bucketIds.length;
          },
        });
        if (this.delete_host_selected === selection) {
          this.$root.$emit('bv::hide::modal', 'delete-host-modal');
        }
      } catch (err) {
        if (this.delete_host_selected === selection) {
          this.delete_host_error = err?.message || this.$t('buckets.deleteFailed');
        }
      } finally {
        // Remove acknowledged stale entries. Reconfirmed replacements need a fresh
        // read: the old request may have deleted them, or they may still exist.
        // Old errors and close events still belong exclusively to their selection.
        let current = this.delete_host_selected;
        while (current && current !== selection) {
          current.reconcileIds = [
            ...new Set([
              ...current.reconcileIds.filter(
                id =>
                  !deletedIds.has(id) || current.bucketCreated[id] !== selection.bucketCreated[id]
              ),
              ...current.bucketIds.filter(
                id =>
                  deletedIds.has(id) && current.bucketCreated[id] !== selection.bucketCreated[id]
              ),
            ]),
          ];
          this.delete_host_reconcile_ids = [
            ...new Set([...this.delete_host_reconcile_ids, ...current.reconcileIds]),
          ];
          current.bucketIds = current.bucketIds.filter(
            id => !deletedIds.has(id) || current.reconcileIds.includes(id)
          );
          current.bucketCount = current.bucketIds.length;
          try {
            await reconcileHostDeletion(this, current);
          } catch (err) {
            if (this.delete_host_selected === current) {
              this.delete_host_error = err?.message || this.$t('buckets.deleteFailed');
            }
          }
          if (this.delete_host_selected === current) break;
          current = this.delete_host_selected;
        }
        // Single-flight spans dismiss/reopen; an old operation cannot overlap a new one.
        this.deleting_host = false;
      }
    },

    async export_bucket_json(bucketId: string) {
      await this.export_json(
        `/0/buckets/${bucketId}/export${this.export_query}`,
        `aw-bucket-export-${bucketId}${this.export_suffix}.json`
      );
    },

    async export_all_buckets_json() {
      await this.export_json(
        `/0/export${this.export_query}`,
        `aw-buckets-export${this.export_suffix}.json`
      );
    },

    open_export(bucketId: string | null) {
      this.export_bucket = bucketId;
      this.export_dialog_open = true;
    },

    async run_export({ format, ...range }: { format: string } & ExportRange) {
      this.export_range = range;
      this.export_dialog_open = false;
      if (this.export_bucket === null) await this.export_all_buckets_json();
      else if (format === 'csv') await this.export_csv(this.export_bucket);
      else await this.export_bucket_json(this.export_bucket);
    },

    async export_json(path: string, filename: string) {
      const url = `${this.$aw.req.defaults.baseURL || ''}${path}`;
      if (androidExportFromUrl(url, filename)) {
        return;
      }
      this.export_inflight += 1;
      this.export_error = null;
      try {
        // Keep the axios client so Authorization: Bearer is sent. blob
        // skips JSON.parse/pretty-print. A 5-minute timeout beats the 30s
        // default without leaving the spinner stuck if the server stalls.
        const response = await this.$aw.req.get(path, {
          timeout: 300_000,
          responseType: 'blob',
        });
        await downloadBlob(filename, response.data, 'application/json');
      } catch (e: unknown) {
        const error = await exportErrorMessage(e);
        this.export_error = this.$t('buckets.exportFailed', { error });
        console.error('JSON export failed:', e);
      } finally {
        this.export_inflight = Math.max(0, this.export_inflight - 1);
      }
    },

    async export_csv(bucketId: string) {
      const filename = `aw-events-export-${bucketId}${this.export_suffix}.csv`;
      const path = `/0/buckets/${encodeURIComponent(bucketId)}/export/csv${this.export_query}`;
      const url = `${this.$aw.req.defaults.baseURL || ''}${path}`;
      // Android WebView: native URL download so the CSV never enters JS memory.
      if (androidExportFromUrl(url, filename)) {
        return;
      }
      this.export_inflight += 1;
      this.export_error = null;
      try {
        // Default local installs have no API token. Let the browser stream the
        // download from the server endpoint so 200 OK lands immediately and
        // the CSV never enters JS memory. Tauri cannot use <a download>, and
        // token-authenticated deployments need Authorization: Bearer, so those
        // still go through the blob client.
        if (!('__TAURI__' in window) && !getStoredApiToken()) {
          const link = document.createElement('a');
          link.href = url;
          link.download = filename;
          link.style.display = 'none';
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          return;
        }
        const response = await this.$aw.req.get(path, {
          timeout: 300_000,
          responseType: 'blob',
        });
        await downloadBlob(filename, response.data, 'text/csv');
      } catch (e: unknown) {
        const error = await exportErrorMessage(e);
        this.export_error = this.$t('buckets.exportFailed', { error });
        console.error('CSV export failed:', e);
      } finally {
        this.export_inflight = Math.max(0, this.export_inflight - 1);
      }
    },
  },
};
</script>
