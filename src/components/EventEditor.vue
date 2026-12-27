<template lang="pug">
b-modal(v-if="event && event.id", :id="'edit-modal-' + event.id", ref="eventEditModal", :title="$t('ui.eventEditor.editTitle')", centered, hide-footer, :no-close-on-backdrop="busy", :no-close-on-esc="busy", :hide-header-close="busy")
  b-alert(v-if="error" show variant="danger")
    | {{ error }}
    b-button.ml-2(v-if="!draftReady", @click="getEvent", :disabled="busy", size="sm")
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
        datetime(type="datetime" v-model="start" :disabled="busy")
      tr
        th {{ $t('ui.eventEditor.end') }}
        datetime(type="datetime" v-model="end" :disabled="busy")
      tr
        th {{ $t('ui.eventEditor.duration') }}
        td {{ editedEvent.duration | friendlyduration }}
    b-alert.mt-2(v-if="endBeforeStart" show variant="warning" data-testid="end-before-start")
      | {{ $t('ui.eventEditor.endBeforeStart') }}

    hr

    table(style="width: 100%")
      tr
        th {{ $t('ui.eventEditor.key') }}
        th {{ $t('ui.eventEditor.value') }}
      tr(v-for="(v, k) in editableData" :key="k")
        td
          b-input(disabled, :value="k", size="sm")
        td
          b-checkbox(v-if="typeof event.data[k] === typeof true", v-model="editedEvent.data[k]", :disabled="busy", style="margin: 0.25em")
          b-input(v-if="typeof event.data[k] === typeof 'string'", v-model="editedEvent.data[k]", :disabled="busy", size="sm")
          b-input(v-if="typeof event.data[k] === 'number'", v-model.number="editedEvent.data[k]", :disabled="busy", size="sm", type="number")

    b-form-group.mt-2(v-if="editableTags" :label="$t('stopwatch.tagsLabel')" :label-for="'event-tags-' + event.id")
      b-form-tags(
        :input-id="'event-tags-' + event.id"
        :input-attrs="{ 'data-testid': 'event-tags' }"
        v-model="tags"
        :disabled="busy"
        separator=","
        add-on-change
        :placeholder="$t('stopwatch.tagsLabel')"
        :add-button-text="$t('ui.activity.add')"
        :tag-remove-label="$t('activityView.remove')"
      )

    hr


    div.float-left
      b-button.mx-1(@click="delete_", variant="danger", :disabled="busy")
        icon.mx-1(name="trash")
        | {{ $t('common.delete') }}
    div.float-right
      b-button.mx-1(@click="close", :disabled="busy")
        icon.mx-1(name="times")
        | {{ $t('common.cancel') }}
      b-button.mx-1(@click="save", variant="primary", :disabled="busy || endBeforeStart")
        icon.mx-1(name="save")
        | {{ $t('common.save') }}
</template>

<style lang="scss"></style>

<script lang="ts">
// This EventEditor can be used to edit events in a specific bucket.
//
// It is used in:
//  - Stopwatch
//  - Bucket viewer
//  - Timeline (on event-click)
//  - Search (soon)

import moment from 'moment';
import _ from 'lodash';
import { parseTags } from '~/util/tags';

import 'vue-awesome/icons/times';
import 'vue-awesome/icons/save';
import 'vue-awesome/icons/trash';

// A JS Date keeps whole milliseconds, aw-server timestamps carry microseconds.
// The part of a timestamp a Date drops, in ms: setTimes() must add it back when
// writing an endpoint the user did not edit.
function subMs(timestamp) {
  if (typeof timestamp !== 'string') return 0;
  const fraction = /\.(\d+)/.exec(timestamp);
  if (!fraction) return 0;
  const inMs = parseFloat(`0.${fraction[1]}`) * 1000;
  return inMs - Math.trunc(inMs);
}

// The end the server stores, in ms. Unlike moment(timestamp).valueOf() it keeps
// the sub-millisecond part of the timestamp, so comparing two ends is exact.
function exactEnd(event) {
  return moment(event.timestamp).valueOf() + subMs(event.timestamp) + event.duration * 1000;
}

function endOf(event) {
  // Whole milliseconds: start + duration in seconds isn't exact.
  return Math.round(exactEnd(event));
}

function setTimes(event, startMs, endMs) {
  event.timestamp = new Date(startMs);
  event.duration = (endMs - startMs) / 1000;
}

// `fresh` with what the user changed between `loaded` and `edited`. An event
// that is still being recorded has grown since the editor opened.
function applyEdits(fresh, loaded, edited) {
  const result = _.cloneDeep(fresh);
  _.forEach(edited.data, (value, key) => {
    if (!_.isEqual(value, loaded.data[key])) result.data[key] = value;
  });
  const startChanged = !moment(edited.timestamp).isSame(loaded.timestamp);
  const endChanged = endOf(edited) !== endOf(loaded);
  if (startChanged && endChanged) {
    setTimes(result, moment(edited.timestamp).valueOf(), endOf(edited));
  } else if (startChanged) {
    // Only the start was edited: keep the server's end, sub-millisecond part included.
    setTimes(result, moment(edited.timestamp).valueOf(), exactEnd(fresh));
  } else if (endChanged) {
    // Only the end was edited: leave the server's timestamp as it is, so its
    // microseconds survive instead of being written back as whole milliseconds.
    result.duration =
      (endOf(edited) - moment(fresh.timestamp).valueOf() - subMs(fresh.timestamp)) / 1000;
  }
  return result;
}

export default {
  name: 'EventEditor',
  props: {
    event: { type: Object },
    bucket_id: { type: String, required: true },
    editableTags: { type: Boolean, default: false },
  },
  data() {
    return {
      editedEvent: null,
      // As read when the editor opened, to tell what the user changed.
      loadedEvent: null,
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
        this.draftSource === this.event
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
        return moment(this.editedEvent.timestamp).format();
      },
      set: function (dt) {
        // vue-datetime can emit empty values or forward native input events.
        if (typeof dt !== 'string' || !moment(dt, moment.ISO_8601, true).isValid()) return;
        // vue-datetime also emits when it is created, with the text it was given.
        // That text has no fractions of a second, so it is not an edit.
        if (moment(dt).isSame(this.start)) return;
        // Keep the end exactly where the server has it, microseconds included.
        setTimes(this.editedEvent, moment(dt).valueOf(), exactEnd(this.editedEvent));
      },
    },
    end: {
      get: function () {
        return moment(endOf(this.editedEvent)).format();
      },
      set: function (dt) {
        if (typeof dt !== 'string' || !moment(dt, moment.ISO_8601, true).isValid()) return;
        if (moment(dt).isSame(this.end)) return;
        // The raw timestamp carries microseconds a Date drops; keep them so the
        // end the user picked is stored exactly instead of 1 ms late.
        const start =
          moment(this.editedEvent.timestamp).valueOf() + subMs(this.editedEvent.timestamp);
        this.editedEvent.duration = (moment(dt).valueOf() - start) / 1000;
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
  beforeDestroy() {
    this.disposed = true;
    this.loadSequence++;
  },
  methods: {
    async save() {
      if (!this.draftReady || this.disposed || this.endBeforeStart) return;
      // Capture before any async suspension: another selection can change
      // this.editedEvent or this.bucket_id while a request is in-flight.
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
      const loadedEvent = this.loadedEvent;
      const draft = this.editedEvent;
      const bucketId = this.bucket_id;
      await this.runMutation('save', bucketId, async () => {
        const fresh = await this.readAgain(bucketId, loadedEvent);
        const merged = applyEdits(fresh, loadedEvent, savedEvent);
        // Valid as drafted, but the times were changed elsewhere meanwhile.
        if (merged.duration < 0) {
          // Show the times that conflict, so the warning matches what is on screen.
          // Advance loadedEvent's times to fresh so retrying after fixing the conflict
          // does not treat the copied server time as a user edit.
          if (this.editedEvent === draft) {
            setTimes(draft, moment(merged.timestamp).valueOf(), endOf(merged));
            if (this.loadedEvent === loadedEvent) {
              setTimes(loadedEvent, moment(fresh.timestamp).valueOf(), endOf(fresh));
            }
          }
          throw new Error(this.$t('ui.eventEditor.endBeforeStart'));
        }
        await this.$aw.replaceEvent(bucketId, merged);
        return merged;
      });
    },
    readAgain(bucketId, loadedEvent) {
      return this.$aw.getEvent(bucketId, loadedEvent.id);
    },
    async delete_() {
      if (!this.draftReady || this.disposed) return;
      const event = this.event;
      const bucketId = this.bucket_id;
      await this.runMutation('delete', bucketId, async () => {
        await this.$aw.deleteEvent(bucketId, event.id);
        return event;
      });
    },
    // Runs one mutation against the server; `request` resolves to the event that
    // parents are given. Parents are told it succeeded only
    // once the request actually has, so a failure leaves the editor open with
    // the user's input intact and retryable.
    //
    // The modal is hidden before the success event is emitted: a parent
    // reacting to it may destroy this component (it is usually rendered behind
    // a v-if on the event being edited), and the ref would be gone by then.
    async runMutation(name, bucketId, request) {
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
      let payload;
      try {
        payload = await request();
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
    // Hiding is best-effort: the modal may already be gone if a parent
    // re-rendered or destroyed this component.
    hideModal() {
      const modal = this.$refs.eventEditModal;
      if (modal) modal.hide();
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
          this.loadedEvent = _.cloneDeep(event);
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
  },
};
</script>
