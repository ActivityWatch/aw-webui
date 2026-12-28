/**
 * LLM provider plumbing for the AI activity summary page.
 *
 * The activity context sent to the provider is built by `~/util/activityContext`.
 */

export type LLMProvider = 'openai' | 'anthropic' | 'ollama';

export interface LLMConfig {
  provider: LLMProvider;
  apiKey: string;
  model: string;
}

export const DEFAULT_MODELS: Record<LLMProvider, string> = {
  openai: 'gpt-6-luna',
  anthropic: 'claude-haiku-5-5',
  ollama: '', // the page offers the installed models
};

// Defaults of earlier versions. The page saved them although nobody chose them,
// and providers switch old models off (OpenAI ends gpt-4o-mini on 2027-01-14).
const FORMER_DEFAULT_MODELS = ['gpt-4o-mini', 'claude-haiku-4-5-20251001'];

// Newer models think before they answer, and that counts towards the limit.
const MAX_TOKENS = 8192;
// Local models are asked not to think. They are slow on many computers, and the
// prompt has to fit in Ollama's context together with the answer.
const LOCAL_MAX_TOKENS = 1024;

// Ollama's default address. It has to match the CSP in index.html.
const OLLAMA_URL = 'http://localhost:11434';

const LS_KEY = 'aw-ai-summary-llm-config';

export function loadLLMConfig(): Partial<LLMConfig> {
  try {
    const raw = localStorage.getItem(LS_KEY);
    const config: Partial<LLMConfig> = raw ? JSON.parse(raw) : {};
    if (!Object.keys(DEFAULT_MODELS).includes(config.provider)) {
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
function answerText(
  text: string,
  { cutOff = false, declined = false, limit = MAX_TOKENS }
): string {
  if (declined) throw new Error('The model declined to answer. Try another prompt or model.');
  if (!text.trim()) {
    throw new Error(
      cutOff
        ? `The model used its limit of ${limit} tokens before it wrote an answer. Try a shorter date range or another model.`
        : 'The model returned an empty answer. Try again or use another model.'
    );
  }
  return cutOff ? `${text}\n\n[Cut off: the answer reached the limit of ${limit} tokens.]` : text;
}

/** Fetch that throws a readable error, also when the browser gets no answer at all. */
async function request(url: string, unreachable: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init).catch(() => {
    throw new Error(unreachable);
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`LLM request failed (${res.status}): ${text.slice(0, 200)}`);
  }
  return res;
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  // The browser hides the reason. OpenAI answers a wrong key without CORS headers, so it ends here.
  const { host } = new URL(url);
  const unreachable = `Could not get an answer from ${host}. Check the API key and the internet connection.`;
  const res = await request(url, unreachable, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return res.json();
}

function requestOllama(path: string, body?: unknown): Promise<Response> {
  const unreachable = `Could not reach Ollama at ${OLLAMA_URL}. Make sure that it is running.`;
  const init = body && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
  return request(`${OLLAMA_URL}${path}`, unreachable, init);
}

interface OllamaModel {
  name: string;
  /** Set for cloud models, which Ollama forwards to a remote server. */
  remote_host?: string;
  /** Older Ollama versions leave this out of the list and only tell it per model. */
  capabilities?: string[];
}

/** Whether a model can chat. Embedding models cannot. If Ollama does not know, the model is offered. */
async function canChat({ name, capabilities }: OllamaModel): Promise<boolean> {
  if (!capabilities) {
    const details = await requestOllama('/api/show', { model: name })
      .then(res => res.json())
      .catch(() => ({}));
    capabilities = details.capabilities;
  }
  return capabilities?.includes('completion') ?? true;
}

/** Names of the installed Ollama models that can chat and that run on this computer. */
export async function listLocalModels(): Promise<string[]> {
  const res = await requestOllama('/api/tags');
  const { models }: { models?: OllamaModel[] } = await res.json();
  const local = (models ?? []).filter(m => !m.remote_host);
  const usable = await Promise.all(local.map(canChat));
  return local.filter((_, i) => usable[i]).map(m => m.name);
}

async function callOllama(model: string, userMessage: string): Promise<string> {
  // Streamed, because a browser gives up on a request that gets no response
  // headers for minutes, which a slow computer can need for a whole summary.
  const res = await requestOllama('/api/chat', {
    model,
    messages: [{ role: 'user', content: userMessage }],
    think: false,
    options: { num_predict: LOCAL_MAX_TOKENS },
  });
  let text = '';
  let cutOff = false;
  for (const line of (await res.text()).split('\n')) {
    if (!line.trim()) continue;
    const chunk = JSON.parse(line);
    if (chunk.error) throw new Error(`LLM request failed: ${chunk.error}`);
    text += chunk.message?.content ?? '';
    cutOff = chunk.done_reason === 'length';
  }
  return answerText(text, { cutOff, limit: LOCAL_MAX_TOKENS });
}

export async function callLLM(config: LLMConfig, userMessage: string): Promise<string> {
  if (config.provider === 'ollama') return callOllama(config.model, userMessage);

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
