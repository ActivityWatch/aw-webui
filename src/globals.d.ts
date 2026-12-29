// We will disable the no-shadow eslint rule for the entire file:
/* eslint-disable no-shadow */

// Constants set at compile time
declare const PRODUCTION: boolean;
declare const AW_SERVER_URL: string;
declare const COMMIT_HASH: string;
declare const AW_RESEARCH_EDITION: boolean;
// JSON-encoded preset category sets shipped by this build (empty string if none).
// See src/util/presetCategories.ts
declare const AW_PRESET_CATEGORY_SETS: string;

interface AndroidExportBridge {
  exportFromUrl?: (url: string, filename: string) => void;
}

interface Window {
  Android?: AndroidExportBridge;
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, any>, Record<string, any>, any>;
  export default component;
}

declare module '*.css';
declare module '*.scss';
declare module 'typeface-varela-round';
