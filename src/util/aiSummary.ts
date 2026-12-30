/**
 * LLM provider plumbing for the AI activity summary page.
 *
 * The activity context sent to the provider is built by `~/util/activityContext`.
 */

export type LLMProvider = 'openai' | 'anthropic';

export interface LLMConfig {
  provider: LLMProvider;
  apiKey: string;
  model: string;
}

export const DEFAULT_MODELS: Record<LLMProvider, string> = {
  openai: 'gpt-6-luna',
  anthropic: 'claude-haiku-5-5',
};

// Defaults of earlier versions. The page saved them although nobody chose them,
// and providers switch old models off (OpenAI ends gpt-4o-mini on 2027-01-14).
const FORMER_DEFAULT_MODELS = ['gpt-4o-mini', 'claude-haiku-4-5-20251001'];

// Newer models think before they answer, and that counts towards the limit.
const MAX_TOKENS = 8192;

const LS_KEY = 'aw-ai-summary-llm-config';

export function loadLLMConfig(): Partial<LLMConfig> {
  try {
    const raw = localStorage.getItem(LS_KEY);
    const config: Partial<LLMConfig> = raw ? JSON.parse(raw) : {};
    if (config.provider !== 'openai' && config.provider !== 'anthropic') {
      delete config.provider;
      delete config.model;
    }
    if (FORMER_DEFAULT_MODELS.includes(config.model)) delete config.model;
    return config;
  } catch {
    return {};
  }
}

export function saveLLMConfig(config: Partial<LLMConfig>): void {
  const persistedConfig = { ...config };
  delete persistedConfig.apiKey;
  localStorage.setItem(LS_KEY, JSON.stringify(persistedConfig));
}

/** The text to show. An answer that is empty or cut off says so, instead of leaving the page blank. */
function answerText(text: string, { cutOff = false, declined = false }): string {
  if (declined) throw new Error('The model declined to answer. Try another prompt or model.');
  if (!text.trim()) {
    throw new Error(
      cutOff
        ? `The model used its limit of ${MAX_TOKENS} tokens before it wrote an answer. Try a shorter date range or another model.`
        : 'The model returned an empty answer. Try again or use another model.'
    );
  }
  return cutOff
    ? `${text}\n\n[Cut off: the answer reached the limit of ${MAX_TOKENS} tokens.]`
    : text;
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }).catch(() => {
    // The browser hides the reason. OpenAI answers a wrong key without CORS headers, so it ends here.
    const { host } = new URL(url);
    throw new Error(
      `Could not get an answer from ${host}. Check the API key and the internet connection.`
    );
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`LLM request failed (${res.status}): ${text.slice(0, 200)}`);
  }
  return res.json();
}

export async function callLLM(config: LLMConfig, userMessage: string): Promise<string> {
  if (!config.apiKey) throw new Error('API key is required');

  if (config.provider === 'openai') {
    const data = await post(
      'https://api.openai.com/v1/chat/completions',
      { Authorization: `Bearer ${config.apiKey}` },
      {
        model: config.model || DEFAULT_MODELS.openai,
        messages: [{ role: 'user', content: userMessage }],
        // Reasoning models reject the older name, max_tokens.
        max_completion_tokens: MAX_TOKENS,
      }
    );
    const choice = data.choices?.[0];
    return answerText(choice?.message?.content ?? '', {
      cutOff: choice?.finish_reason === 'length',
      declined: choice?.finish_reason === 'content_filter' || Boolean(choice?.message?.refusal),
    });
  }

  if (config.provider === 'anthropic') {
    const data = await post(
      'https://api.anthropic.com/v1/messages',
      {
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
        // Without this opt-in Anthropic answers browser requests without CORS
        // headers, so the browser blocks every request. The name warns about
        // shipping a shared key to visitors; here users enter their own key.
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      {
        model: config.model || DEFAULT_MODELS.anthropic,
        max_tokens: MAX_TOKENS,
        messages: [{ role: 'user', content: userMessage }],
      }
    );
    // The answer can start with thinking blocks, which have no text.
    const text = (data.content ?? [])
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('');
    return answerText(text, {
      cutOff: data.stop_reason === 'max_tokens',
      declined: data.stop_reason === 'refusal',
    });
  }

  throw new Error(`Unknown provider: ${config.provider}`);
}
