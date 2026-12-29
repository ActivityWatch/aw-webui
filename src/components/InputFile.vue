<template lang="pug">
//- File picker with a hint of our own: the one browsers draw names neither
//- dropping a file nor follows the language of the interface.
.input-group.input-file(:class="{ 'input-file-drop': dragging }")
  span.form-control.text-truncate
    | {{ dragging ? dropPlaceholder : modelValue ? modelValue.name : placeholder }}
  span.input-group-text {{ browseText }}
  input.input-file-control(
    ref="input"
    type="file"
    :aria-label="placeholder"
    @change="onChange"
    @dragenter="dragging = true"
    @dragleave="dragging = false"
    @drop="dragging = false"
  )
</template>

<script lang="ts">
export default {
  name: 'InputFile',
  props: {
    modelValue: { type: Object, default: null },
    placeholder: { type: String, required: true },
    dropPlaceholder: { type: String, required: true },
    browseText: { type: String, required: true },
  },
  emits: ['update:modelValue'],
  data() {
    return { dragging: false };
  },
  watch: {
    // Without this, choosing the same file again would not count as a change.
    modelValue(file: File | null) {
      if (!file) (this.$refs.input as HTMLInputElement).value = '';
    },
  },
  methods: {
    onChange(event: Event) {
      this.$emit('update:modelValue', (event.target as HTMLInputElement).files?.[0] ?? null);
    },
  },
};
</script>

<style lang="scss" scoped>
.input-file {
  position: relative;
}

// Lies invisibly over the whole field, so the browser does the choosing,
// the dropping and the keyboard.
.input-file-control {
  position: absolute;
  inset: 0;
  z-index: 5;
  width: 100%;
  opacity: 0;
  cursor: pointer;
}

.input-file:focus-within,
.input-file-drop {
  border-radius: var(--bs-border-radius);
  box-shadow: 0 0 0 0.2rem rgba(0, 123, 255, 0.25);
}
</style>
