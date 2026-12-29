<template lang="pug">
b-modal(v-if="event && event.id", :model-value="open", @update:model-value="onOpenChange", :title="$t('ui.eventEditor.editTitle')", centered, hide-footer, :no-close-on-backdrop="busy", :no-close-on-esc="busy", :hide-header-close="busy")
  b-alert(v-if="error" :model-value="true" variant="danger")
    | {{ error }}
    b-button.ms-2(v-if="!draftReady", @click="getEvent", :disabled="busy", size="sm")
      | {{ $t('activity.refresh') }}

  div(v-if="!draftReady && !error")
    | {{ $t('ui.eventEditor.loading') }}

  div(v-if="draftReady")
    table(style="width: 100%")
      tr
        th {{ $t('ui.eventEditor.bucket') }}
        td {{ bucket_id }}
      tr
        th ID
        td {{ event.id }}
      tr
        th {{ $t('ui.eventEditor.start') }}
        td
          input(type="datetime-local" step="1" v-model="start" :disabled="busy")
      tr
        th {{ $t('ui.eventEditor.end') }}
        td
          input(type="datetime-local" step="1" v-model="end" :disabled="busy")
      tr
        th {{ $t('ui.eventEditor.duration') }}
        td {{ friendlyduration(editedEvent.duration) }}
    b-alert.mt-2(v-if="endBeforeStart" :model-value="true" variant="warning" data-testid="end-before-start")
      | {{ $t('ui.eventEditor.endBeforeStart') }}

    hr

    table(style="width: 100%")
      tr
        th {{ $t('ui.eventEditor.key') }}
        th {{ $t('ui.eventEditor.value') }}
      tr(v-for="(v, k) in editableData" :key="k")
        td
          b-form-input(disabled, :model-value="k", size="sm")
        td
          b-form-checkbox(v-if="typeof event.data[k] === typeof true", v-model="editedEvent.data[k]", :disabled="busy", style="margin: 0.25em")
          b-form-input(v-if="typeof event.data[k] === typeof 'string'", v-model="editedEvent.data[k]", :disabled="busy", size="sm")
          b-form-input(v-if="typeof event.data[k] === 'number'", v-model.number="editedEvent.data[k]", :disabled="busy", size="sm", type="number")

    b-form-group.form-group.mt-2(v-if="editableTags" :label="$t('stopwatch.tagsLabel')" :label-for="'event-tags-' + event.id")
      b-form-tags(
        :input-id="'event-tags-' + event.id"
        :input-attrs="{ 'data-testid': 'event-tags' }"
        :model-value="tags"
        @update:model-value="setTags"
        :disabled="busy"
        separator=","
        add-on-change
        :placeholder="$t('stopwatch.tagsLabel')"
        :add-button-text="$t('ui.activity.add')"
      )
        template(#tag="{ tag, removeTag }")
          b-form-tag(:remove-label="$t('activityView.remove')" :disabled="busy" @remove="removeTag(tag)") {{ tag }}

    hr


    div.float-start
      b-button.mx-1(@click="delete_", variant="danger", :disabled="busy")
        icon.mx-1(name="trash")
        | {{ $t('common.delete') }}
    div.float-end
      b-button.mx-1(@click="close", :disabled="busy")
        icon.mx-1(name="times")
        | {{ $t('common.cancel') }}
      b-button.mx-1(@click="save", variant="primary", :disabled="busy || endBeforeStart")
        icon.mx-1(name="save")
        | {{ $t('common.save') }}
</template>

<style lang="scss"></style>

<script lang="ts">
import { toRaw } from 'vue';
// This EventEditor can be used to edit events in a specific bucket.
//
// It is used in:
//  - Stopwatch
//  - Bucket viewer
//  - Timeline (on event-click)
//  - Search (soon)

import moment from 'moment';
import _ from 'lodash';
import { friendlyduration } from '~/util/filters';
import { parseTags } from '~/util/tags';

export default {
  name: 'EventEditor',
  props: {
    event: { type: Object },
    bucket_id: { type: String, required: true },
    // Whether the editor dialog is shown (v-model:open)
    open: { type: Boolean, default: false },
    editableTags: { type: Boolean, default: false },
  },
  emits: ['save', 'delete', 'saved', 'deleted', 'close', 'update:open'],
  data() {
    return {
      editedEvent: null,
      draftIdentity: null,
      draftSource: null,
      loadSequence: 0,
      disposed: false,
      tags: [],
      // Name of the mutation in flight ('save' / 'delete'), else null.
      pending: null,
      error: '',
    };
  },
  computed: {
    editableData() {
      const data = this.editedEvent ? this.editedEvent.data : {};
      return this.editableTags ? _.omit(data, 'tags') : data;
    },
    selectionIdentity() {
      return this.bucket_id && this.event && this.event.id
        ? JSON.stringify([this.bucket_id, this.event.id])
        : null;
    },
    // Object replacement is a new editing session even for the same bucket/ID
    // (for example, reopening a timeline event after cancelling its draft).
    selectionSource() {
      return { identity: this.selectionIdentity, event: this.event };
    },
    draftReady() {
      return (
        this.editedEvent !== null &&
        this.draftIdentity === this.selectionIdentity &&
        toRaw(this.draftSource) === toRaw(this.event)
      );
    },
    busy() {
      return this.pending !== null;
    },
    // Editing start or end keeps the other fixed, so either can make this negative.
    endBeforeStart() {
      return this.editedEvent !== null && this.editedEvent.duration < 0;
    },
    start: {
      get: function () {
        return moment(this.editedEvent.timestamp).format('YYYY-MM-DDTHH:mm:ss');
      },
      set: function (dt) {
        // vue-datetime can emit empty values or forward native input events.
        if (typeof dt !== 'string' || !moment(dt, moment.ISO_8601, true).isValid()) return;
        // Duration needs to be set first since otherwise the computed for end will use the new timestamp
        this.editedEvent.duration = moment(this.end).diff(dt, 'seconds');
        this.editedEvent.timestamp = new Date(dt);
      },
    },
    end: {
      get: function () {
        const end = moment(this.editedEvent.timestamp).add(this.editedEvent.duration, 'seconds');
        return end.format('YYYY-MM-DDTHH:mm:ss');
      },
      set: function (dt) {
        if (typeof dt !== 'string' || !moment(dt, moment.ISO_8601, true).isValid()) return;
        this.editedEvent.duration = moment(dt).diff(this.editedEvent.timestamp, 'seconds');
      },
    },
  },
  watch: {
    selectionSource() {
      this.getEvent();
    },
  },
  mounted: async function () {
    await this.getEvent();
  },
  beforeUnmount() {
    this.disposed = true;
    this.loadSequence++;
  },
  methods: {
    // The tag field lets a tag through that is there already.
    setTags(tags: string[]) {
      this.tags = _.uniq(tags);
    },
    friendlyduration,
    async save() {
      if (!this.draftReady || this.disposed || this.endBeforeStart) return;
      // Capture before any async suspension: another selection can change
      // this.editedEvent or this.bucket_id while replaceEvent is in-flight.
      const savedEvent = _.cloneDeep(this.editedEvent);
      // Edit the array directly: joining and reparsing would split existing
      // tag names containing commas when an unrelated tag is added or removed.
      // Show legacy strings as chips, but retain their exact stored value on
      // unrelated edits. A changed chip array (including clearing it) opts in
      // to array storage. Unsupported legacy shapes still start with no chips.
      const originalTags = savedEvent.data.tags;
      const legacyTags = typeof originalTags === 'string' ? parseTags(originalTags) : [];
      if (this.editableTags && (Array.isArray(originalTags) || !_.isEqual(this.tags, legacyTags))) {
        savedEvent.data.tags = [...this.tags];
      }
      const bucketId = this.bucket_id;
      await this.runMutation('save', savedEvent, bucketId, () =>
        this.$aw.replaceEvent(bucketId, savedEvent)
      );
    },
    async delete_() {
      if (!this.draftReady || this.disposed) return;
      const event = this.event;
      const bucketId = this.bucket_id;
      await this.runMutation('delete', event, bucketId, () =>
        this.$aw.deleteEvent(bucketId, event.id)
      );
    },
    // Runs one mutation against the server. Parents are told it succeeded only
    // once the request actually has, so a failure leaves the editor open with
    // the user's input intact and retryable.
    //
    // The modal is hidden before the success event is emitted: a parent
    // reacting to it may destroy this component (it is usually rendered behind
    // a v-if on the event being edited), and the ref would be gone by then.
    async runMutation(name, payload, bucketId, request) {
      if (this.pending) return;
      const identity = this.selectionIdentity;
      const source = this.selectionSource;
      const sequence = this.loadSequence;
      const stillSelected = () =>
        !this.disposed &&
        this.selectionIdentity === identity &&
        this.selectionSource === source &&
        this.loadSequence === sequence;
      this.pending = name;
      this.error = '';
      try {
        await request();
      } catch (e) {
        console.error(e);
        if (stillSelected()) this.error = this.requestErrorMessage(e, name);
        return;
      } finally {
        this.pending = null;
      }

      // The editor may have been pointed at a different event while the
      // request was in flight; a late response must not act on the new one.
      if (stillSelected()) {
        this.hideModal();
        this.$emit(name, payload);
      } else if (!this.disposed && this.selectionIdentity === identity) {
        // A reopened or reloaded draft may have read the event before this
        // write committed. Invalidate it synchronously and read after the write;
        // do not close the new editing session or let it submit stale data.
        this.getEvent();
      }
      // The server did change, so this is reported even after the editor moved
      // on. It carries the bucket, for parents that patch their view in place.
      this.$emit(name === 'save' ? 'saved' : 'deleted', payload, bucketId);
    },
    requestErrorMessage(e, name) {
      const response = e && e.response;
      const serverMessage = response && response.data && response.data.message;
      const verb = name === 'delete' ? 'delete' : 'save';
      return serverMessage || (e && e.message) || `Failed to ${verb} event.`;
    },
    // The parent owns the open state (v-model:open).
    hideModal() {
      this.$emit('update:open', false);
    },
    async getEvent() {
      const source = this.selectionSource;
      const identity = source.identity;
      const sequence = ++this.loadSequence;
      this.editedEvent = null;
      this.draftIdentity = null;
      this.draftSource = null;
      this.tags = [];
      this.error = '';
      if (!identity || this.disposed) return;
      const bucketId = this.bucket_id;
      const eventId = this.event.id;
      const stillSelected = () =>
        !this.disposed && this.selectionSource === source && this.loadSequence === sequence;
      try {
        const event = await this.$aw.getEvent(bucketId, eventId);
        if (stillSelected()) {
          this.editedEvent = event;
          const tags = this.editedEvent.data.tags;
          this.tags = Array.isArray(tags)
            ? [...tags]
            : typeof tags === 'string'
            ? parseTags(tags)
            : [];
          this.draftIdentity = identity;
          this.draftSource = source.event;
        }
      } catch (e) {
        if (stillSelected()) {
          const response = e && e.response;
          this.error =
            (response && response.data && response.data.message) ||
            (e && e.message) ||
            'Failed to load event.';
        }
      }
    },
    close() {
      if (this.pending) return;
      this.hideModal();
      this.$emit('close', this.event);
    },
    onOpenChange(isOpen: boolean) {
      if (isOpen) this.$emit('update:open', true);
      else this.close();
    },
  },
};
</script>
