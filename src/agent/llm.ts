// =============================================================================
// llm.ts
// OpenRouter client used by the DocuAI agent.
// =============================================================================

import dotenv from 'dotenv';

import { DEFAULT_MAX_TOKENS, DEFAULT_OPENROUTER_MODEL, LLM_TIMEOUT_MS } from '../config.js';
import type { Message } from '../types.js';

dotenv.config({ quiet: true });

interface OpenRouterResponse {
  choices?: {
    message?: {
      content?: unknown;
    };
  }[];
}

function getMaxTokens(): number {
  const raw = (process.env.OPENROUTER_MAX_TOKENS ?? '').trim();
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_TOKENS;
}

/** Calls OpenRouter with the conversation history and returns the trimmed response text. */
export async function callLLM(messages: readonly Message[], systemPrompt: string): Promise<string> {
  const apiKey = (process.env.OPENROUTER_API_KEY ?? '').trim();
  const model = (process.env.OPENROUTER_MODEL ?? '').trim() || DEFAULT_OPENROUTER_MODEL;

  if (!apiKey || apiKey === 'your_key') {
    throw new Error('Please configure a valid OPENROUTER_API_KEY in your .env file.');
  }

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/shwet1808/DocuAI',
      'X-Title': 'DocuAI',
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: systemPrompt }, ...messages],
      temperature: 0.3,
      max_tokens: getMaxTokens(),
    }),
    signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenRouter API error: ${response.status} - ${errorText}`);
  }

  const data = (await response.json()) as OpenRouterResponse;
  const content = data.choices?.[0]?.message?.content;

  if (typeof content !== 'string' || content.trim() === '') {
    throw new Error('LLM returned an empty response.');
  }

  return content.trim();
}
