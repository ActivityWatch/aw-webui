import { reactive } from 'vue';

// Shared state for the API key prompt. Requests that fail with 401 at the same
// time wait on one prompt, so the user is asked once, not once per request.
export const apiTokenPromptState = reactive({
  visible: false,
  // True when the server rejected a key we already sent (wrong or rotated key).
  rejected: false,
});

let pendingPrompt: Promise<string | null> | null = null;
let settle: ((token: string | null) => void) | null = null;

export function requestApiToken(rejected: boolean): Promise<string | null> {
  if (pendingPrompt) {
    apiTokenPromptState.rejected = apiTokenPromptState.rejected || rejected;
    return pendingPrompt;
  }
  apiTokenPromptState.rejected = rejected;
  apiTokenPromptState.visible = true;
  pendingPrompt = new Promise(resolve => {
    settle = resolve;
  });
  return pendingPrompt;
}

function finish(token: string | null): void {
  const resolve = settle;
  pendingPrompt = null;
  settle = null;
  apiTokenPromptState.visible = false;
  apiTokenPromptState.rejected = false;
  resolve?.(token);
}

export function submitApiToken(token: string): void {
  const trimmed = token.trim();
  if (trimmed) finish(trimmed);
}

export function cancelApiTokenPrompt(): void {
  finish(null);
}
