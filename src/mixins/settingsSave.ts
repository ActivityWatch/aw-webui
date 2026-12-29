import { defineComponent } from 'vue';
import { useSettingsStore } from '~/stores/settings';

// For settings controls that save on change. update() keeps a rejected value so a
// later save can retry it, so without an error the control looks saved until the
// next reload (#1415). Show `saveError` in the template of every widget using this.
export default defineComponent({
  data() {
    return {
      // Keyed by setting: controls in one widget save independently, so a result
      // for one must not hide or clear another's failure.
      saveErrors: {} as Record<string, string>,
      saveSeqs: {} as Record<string, number>,
    };
  },
  computed: {
    saveError(): string {
      return Object.values(this.saveErrors as Record<string, string>).find(Boolean) || '';
    },
  },
  methods: {
    saveSetting(name: string, value: unknown) {
      this.saveErrors[name] = '';
      // Saves of the same setting can overlap (two quick clicks); only the latest
      // one may report, so a slow failure of an older save cannot override a newer
      // success.
      const seq = (this.saveSeqs[name] || 0) + 1;
      this.saveSeqs[name] = seq;
      Promise.resolve(useSettingsStore().update({ [name]: value })).catch(error => {
        if (seq !== this.saveSeqs[name]) return;
        this.saveErrors[name] = error instanceof Error ? error.message : String(error);
      });
    },
  },
});
