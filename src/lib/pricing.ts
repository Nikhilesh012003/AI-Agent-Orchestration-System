import type { ProviderId, UsageMetrics } from '../types/workflow';

const MODEL_RATES_PER_1M: Record<string, { input: number; output: number }> = {
  'gemini-helium': { input: 0.1, output: 0.4 },
  'gemini-3.5-flash-lite': { input: 0.075, output: 0.3 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10.0 },
  'o4-mini': { input: 1.1, output: 4.4 },
  'claude-3-5-sonnet-latest': { input: 3.0, output: 15.0 },
  'claude-3-5-haiku-latest': { input: 0.8, output: 4.0 },
  'llama-3.3-70b-versatile': { input: 0.59, output: 0.79 },
  'llama-3.1-8b-instant': { input: 0.05, output: 0.08 },
  'mistral-small-latest': { input: 0.2, output: 0.6 },
  'mistral-large-latest': { input: 2.0, output: 6.0 },
};

export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function computeUsageCost(
  providerId: ProviderId,
  modelId: string,
  inputTokens: number,
  outputTokens: number,
  isEstimated: boolean,
): UsageMetrics {
  if (providerId === 'ollama' || providerId === 'custom') {
    return { inputTokens, outputTokens, estimatedCostUsd: 0, isEstimated };
  }
  const normalized = modelId.replace(/^[^/]+\//, '');
  const rate =
    MODEL_RATES_PER_1M[modelId] ||
    MODEL_RATES_PER_1M[normalized] || { input: 0.5, output: 1.5 };

  const cost = (inputTokens * rate.input + outputTokens * rate.output) / 1_000_000;
  return {
    inputTokens,
    outputTokens,
    estimatedCostUsd: Number(cost.toFixed(6)),
    isEstimated,
  };
}

export function formatCostUsd(value: number): string {
  if (value <= 0) return '$0.00';
  if (value < 0.001) return `<$0.001`;
  return `$${value.toFixed(4)}`;
}
