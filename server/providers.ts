import { GoogleGenAI } from '@google/genai';
import { isSafeConfiguredServiceUrl, isSafeLoopbackUrl, sanitizeErrorMessage } from './security.ts';

export type ProviderId =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'groq'
  | 'mistral'
  | 'ollama'
  | 'custom';

export interface ProviderDescriptor {
  id: ProviderId;
  label: string;
  configured: boolean;
  local: boolean;
  supportsStreaming: boolean;
  models: Array<{ id: string; label: string }>;
  envKeyName: string;
}

const PROVIDER_CATALOG: Record<
  ProviderId,
  {
    label: string;
    local: boolean;
    envKeyName: string;
    endpoint?: string;
    models: Array<{ id: string; label: string }>;
  }
> = {
  gemini: {
    label: 'Google Gemini',
    local: false,
    envKeyName: 'GEMINI_API_KEY',
    models: [
      { id: 'gemini-helium', label: 'Gemini Helium' },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite' },
    ],
  },
  openai: {
    label: 'OpenAI',
    local: false,
    envKeyName: 'OPENAI_API_KEY',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    models: [
      { id: 'gpt-4o-mini', label: 'GPT-4o mini' },
      { id: 'gpt-4o', label: 'GPT-4o' },
      { id: 'o4-mini', label: 'o4-mini' },
    ],
  },
  anthropic: {
    label: 'Anthropic',
    local: false,
    envKeyName: 'ANTHROPIC_API_KEY',
    endpoint: 'https://api.anthropic.com/v1/messages',
    models: [
      { id: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet' },
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
    ],
  },
  openrouter: {
    label: 'OpenRouter',
    local: false,
    envKeyName: 'OPENROUTER_API_KEY',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    models: [
      { id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash (via OpenRouter)' },
      { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4 (via OpenRouter)' },
      { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini (via OpenRouter)' },
    ],
  },
  groq: {
    label: 'Groq',
    local: false,
    envKeyName: 'GROQ_API_KEY',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    models: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B' },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant' },
    ],
  },
  mistral: {
    label: 'Mistral',
    local: false,
    envKeyName: 'MISTRAL_API_KEY',
    endpoint: 'https://api.mistral.ai/v1/chat/completions',
    models: [
      { id: 'mistral-small-latest', label: 'Mistral Small' },
      { id: 'mistral-large-latest', label: 'Mistral Large' },
    ],
  },
  ollama: {
    label: 'Ollama (Local)',
    local: true,
    envKeyName: 'OLLAMA_BASE_URL',
    models: [
      { id: 'llama3.2', label: 'Llama 3.2 (Local)' },
      { id: 'qwen2.5-coder:7b', label: 'Qwen 2.5 Coder 7B (Local)' },
      { id: 'mistral', label: 'Mistral (Local)' },
    ],
  },
  custom: {
    label: 'Qwen 3.8 Wrapper',
    local: false,
    envKeyName: 'CUSTOM_LLM_BASE_URL',
    models: [
      { id: 'qwen-3.8', label: 'Qwen 3.8 (Wrapper)' },
    ],
  },
};

const GEMINI_ALLOWED_MODELS = new Set(['gemini-helium', 'gemini-3.5-flash-lite']);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in server environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getProviderApiKey(providerId: ProviderId): string {
  const keyName = PROVIDER_CATALOG[providerId].envKeyName;
  const raw = process.env[keyName]?.trim() || '';
  if (!raw || raw === 'MY_GEMINI_API_KEY') return '';
  return raw;
}

export function isCustomProviderLoopback(): boolean {
  return isSafeLoopbackUrl(process.env.CUSTOM_LLM_BASE_URL) !== null;
}

export function isProviderConfigured(providerId: ProviderId): boolean {
  if (providerId === 'ollama') {
    return isSafeLoopbackUrl(process.env.OLLAMA_BASE_URL) !== null;
  }
  if (providerId === 'custom') {
    return isSafeConfiguredServiceUrl(process.env.CUSTOM_LLM_BASE_URL) !== null;
  }
  return Boolean(getProviderApiKey(providerId));
}

export function listProviders(): ProviderDescriptor[] {
  const customLabel = process.env.CUSTOM_LLM_LABEL?.trim() || 'Qwen 3.8 Wrapper';
  const customModel = process.env.CUSTOM_LLM_MODEL?.trim() || 'qwen-3.8';

  return (Object.keys(PROVIDER_CATALOG) as ProviderId[]).map((id) => {
    const def = PROVIDER_CATALOG[id];
    const isCustom = id === 'custom';
    return {
      id,
      label: isCustom ? customLabel : def.label,
      configured: isProviderConfigured(id),
      local: isCustom ? isCustomProviderLoopback() : def.local,
      supportsStreaming: true,
      models: isCustom
        ? [{ id: customModel, label: `${customModel} (Wrapper)` }]
        : def.models,
      envKeyName: def.envKeyName,
    };
  });
}

export function isValidProviderId(val: unknown): val is ProviderId {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(PROVIDER_CATALOG, val);
}

export interface StreamStepParams {
  providerId: ProviderId;
  modelId: string;
  systemInstruction: string;
  userInput: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  signal?: AbortSignal;
  onThought?: (text: string) => void;
  onDelta: (text: string) => void;
}

export interface StreamStepResult {
  text: string;
  thought: string;
  modelUsed: string;
  inputTokens: number;
  outputTokens: number;
  isEstimated: boolean;
}

const CUSTOM_MODEL_RE = /^[a-zA-Z0-9._:/-]{2,120}$/;

function sanitizeModelId(providerId: ProviderId, rawModelId: string): string {
  const trimmed = rawModelId.trim();
  if (providerId === 'gemini') {
    return GEMINI_ALLOWED_MODELS.has(trimmed) ? trimmed : 'gemini-helium';
  }
  if (CUSTOM_MODEL_RE.test(trimmed)) return trimmed;
  return PROVIDER_CATALOG[providerId].models[0].id;
}

function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function resolveOpenAiEndpoint(providerId: ProviderId): { url: string; apiKey: string } {
  if (providerId === 'ollama') {
    const base = isSafeLoopbackUrl(process.env.OLLAMA_BASE_URL);
    if (!base) {
      throw new Error('OLLAMA_BASE_URL must be configured as a local loopback URL (e.g. http://127.0.0.1:11434).');
    }
    return {
      url: new URL('/v1/chat/completions', base).toString(),
      apiKey: 'ollama',
    };
  }
  if (providerId === 'custom') {
    const base = isSafeConfiguredServiceUrl(process.env.CUSTOM_LLM_BASE_URL);
    if (!base) {
      throw new Error('CUSTOM_LLM_BASE_URL is not configured or points to a restricted address.');
    }
    const rawStr = base.toString().replace(/\/+$/, '');
    const fullUrl = /\/chat\/completions$/i.test(rawStr)
      ? rawStr
      : /\/v1$/i.test(rawStr)
        ? `${rawStr}/chat/completions`
        : `${rawStr}/v1/chat/completions`;
    return {
      url: fullUrl,
      apiKey: process.env.CUSTOM_LLM_API_KEY?.trim() || '',
    };
  }
  const def = PROVIDER_CATALOG[providerId];
  const apiKey = getProviderApiKey(providerId);
  if (!apiKey) {
    throw new Error(`${def.envKeyName} is not configured on the server.`);
  }
  if (!def.endpoint) {
    throw new Error(`Provider ${def.label} does not have a configured endpoint.`);
  }
  return { url: def.endpoint, apiKey };
}

export async function streamProviderStep(params: StreamStepParams): Promise<StreamStepResult> {
  const { providerId, systemInstruction, userInput, thinkingLevel, signal, onDelta, onThought } = params;
  const estIn = estimateTokens(`${systemInstruction}\n${userInput}`);

  if (providerId === 'gemini') {
    const model = sanitizeModelId('gemini', params.modelId);
    const ai = getGeminiClient();
    const safeThinking =
      model === 'gemini-3.5-flash-lite'
        ? thinkingLevel === 'low' || thinkingLevel === 'medium' || thinkingLevel === 'high'
          ? thinkingLevel
          : 'minimal'
        : thinkingLevel || 'low';

    const stream = await ai.interactions.create({
      model,
      input: userInput,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: safeThinking },
      stream: true,
      store: false,
    });

    let fullText = '';
    let fullThought = '';

    for await (const event of stream) {
      if (signal?.aborted) break;
      if (event.event_type === 'step.delta') {
        const delta = event.delta as { type?: string; text?: string };
        if (delta.type === 'text' && delta.text) {
          fullText += delta.text;
          onDelta(delta.text);
        } else if (delta.type === 'thought_summary' && delta.text) {
          fullThought += delta.text;
          onThought?.(delta.text);
        }
      }
    }

    return {
      text: fullText,
      thought: fullThought,
      modelUsed: model,
      inputTokens: estIn,
      outputTokens: estimateTokens(fullText + fullThought),
      isEstimated: true,
    };
  }

  if (providerId === 'anthropic') {
    const apiKey = getProviderApiKey('anthropic');
    if (!apiKey) {
      throw new Error('ANTHROPIC_API_KEY is not configured on the server.');
    }
    const model = sanitizeModelId('anthropic', params.modelId);
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        system: systemInstruction,
        stream: true,
        messages: [{ role: 'user', content: userInput }],
      }),
      signal,
    });

    if (!response.ok || !response.body) {
      const errText = await response.text().catch(() => '');
      throw new Error(`Anthropic request failed (${response.status}): ${sanitizeErrorMessage(errText)}`);
    }

    let fullText = '';
    let realIn = 0;
    let realOut = 0;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as {
            type?: string;
            message?: { usage?: { input_tokens?: number } };
            usage?: { output_tokens?: number };
            delta?: { type?: string; text?: string };
          };
          if (parsed.type === 'message_start' && typeof parsed.message?.usage?.input_tokens === 'number') {
            realIn = parsed.message.usage.input_tokens;
          } else if (parsed.type === 'message_delta' && typeof parsed.usage?.output_tokens === 'number') {
            realOut = parsed.usage.output_tokens;
          } else if (parsed.type === 'content_block_delta' && parsed.delta?.type === 'text_delta' && parsed.delta.text) {
            fullText += parsed.delta.text;
            onDelta(parsed.delta.text);
          }
        } catch {
          // Ignore non-JSON keepalive lines
        }
      }
    }

    const hasReal = realIn > 0 || realOut > 0;
    return {
      text: fullText,
      thought: '',
      modelUsed: model,
      inputTokens: realIn > 0 ? realIn : estIn,
      outputTokens: realOut > 0 ? realOut : estimateTokens(fullText),
      isEstimated: !hasReal,
    };
  }

  // OpenAI-compatible SSE streaming (OpenAI, OpenRouter, Groq, Mistral, Ollama, Custom Wrapper)
  const { url, apiKey } = resolveOpenAiEndpoint(providerId);
  const customDefaultModel = process.env.CUSTOM_LLM_MODEL?.trim() || 'qwen-3.8';
  const model =
    providerId === 'custom'
      ? CUSTOM_MODEL_RE.test(params.modelId.trim())
        ? params.modelId.trim()
        : customDefaultModel
      : sanitizeModelId(providerId, params.modelId);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (providerId === 'openrouter') {
    headers['X-Title'] = 'Orbital Relay';
  }

  const bodyPayload: Record<string, unknown> = {
    model,
    stream: true,
    messages: [
      { role: 'system', content: systemInstruction },
      { role: 'user', content: userInput },
    ],
  };
  if (providerId === 'openai' || providerId === 'groq' || providerId === 'openrouter') {
    bodyPayload.stream_options = { include_usage: true };
  }

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(bodyPayload),
    signal,
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => '');
    throw new Error(`${PROVIDER_CATALOG[providerId].label} request failed (${response.status}): ${sanitizeErrorMessage(errText)}`);
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string }; text?: string }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text =
      data.choices?.[0]?.message?.content ||
      data.choices?.[0]?.text ||
      '';
    if (text) onDelta(text);
    const realIn = typeof data.usage?.prompt_tokens === 'number' ? data.usage.prompt_tokens : 0;
    const realOut = typeof data.usage?.completion_tokens === 'number' ? data.usage.completion_tokens : 0;
    const hasReal = realIn > 0 || realOut > 0;
    return {
      text,
      thought: '',
      modelUsed: model,
      inputTokens: realIn > 0 ? realIn : estIn,
      outputTokens: realOut > 0 ? realOut : estimateTokens(text),
      isEstimated: !hasReal,
    };
  }

  let fullText = '';
  let realIn = 0;
  let realOut = 0;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const chunk = parsed.choices?.[0]?.delta?.content;
        if (chunk) {
          fullText += chunk;
          onDelta(chunk);
        }
        if (parsed.usage) {
          if (typeof parsed.usage.prompt_tokens === 'number') realIn = parsed.usage.prompt_tokens;
          if (typeof parsed.usage.completion_tokens === 'number') realOut = parsed.usage.completion_tokens;
        }
      } catch {
        // Ignore partial frames
      }
    }
  }

  const hasReal = realIn > 0 || realOut > 0;
  return {
    text: fullText,
    thought: '',
    modelUsed: model,
    inputTokens: realIn > 0 ? realIn : estIn,
    outputTokens: realOut > 0 ? realOut : estimateTokens(fullText),
    isEstimated: !hasReal,
  };
}

export async function runStructuredJson<T>(params: {
  providerId?: ProviderId;
  modelId?: string;
  systemInstruction: string;
  userInput: string;
  schema: Record<string, unknown>;
}): Promise<T> {
  const providerId: ProviderId =
    params.providerId && isProviderConfigured(params.providerId) ? params.providerId : 'gemini';

  if (providerId === 'gemini') {
    const model =
      params.modelId && GEMINI_ALLOWED_MODELS.has(params.modelId) ? params.modelId : 'gemini-helium';
    const ai = getGeminiClient();
    const interaction = await ai.interactions.create({
      model,
      input: params.userInput,
      system_instruction: params.systemInstruction,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: params.schema,
      },
    });
    const text = interaction.output_text?.trim();
    if (!text) {
      throw new Error('Model returned an empty JSON response.');
    }
    return JSON.parse(text) as T;
  }

  // Fallback for non-Gemini providers configured locally
  let buffer = '';
  await streamProviderStep({
    providerId,
    modelId: params.modelId || PROVIDER_CATALOG[providerId].models[0].id,
    systemInstruction: `${params.systemInstruction}\nReturn strictly valid JSON only without markdown fences.`,
    userInput: params.userInput,
    onDelta: (chunk) => {
      buffer += chunk;
    },
  });

  const cleaned = buffer
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  return JSON.parse(cleaned) as T;
}
