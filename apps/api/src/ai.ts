import OpenAI from 'openai';
import { z } from 'zod';

interface StructuredRequest {
  name: string;
  instructions: string;
  input: object;
  format: Record<string, unknown>;
  maxTokens: number;
  timeoutMs?: number;
}

export interface StudyAI {
  provider: 'openai' | 'ollama' | 'openrouter';
  generate(request: StructuredRequest): Promise<unknown>;
}

const chatMessage = z.object({ message: z.object({ content: z.string() }) });
const openRouterResponse = z.object({ choices: z.array(chatMessage).min(1) });
const museFreeModel = 'meta/muse-ember-1.1:free';

function openRouterAI(apiKey: string): StudyAI {
  return {
    provider: 'openrouter',
    async generate({ name, instructions, input, format, maxTokens, timeoutMs = 60_000 }) {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model: museFreeModel,
          // This model uses reasoning tokens before writing the JSON response.
          max_completion_tokens: maxTokens + 2048,
          messages: [
            { role: 'system', content: instructions },
            { role: 'user', content: JSON.stringify(input) },
          ],
          response_format: { type: 'json_schema', json_schema: { name, strict: true, schema: format } },
          provider: { require_parameters: true, max_price: { prompt: '0', completion: '0', request: '0' } },
        }),
      });
      if (!response.ok) throw new Error(`OpenRouter returned HTTP ${response.status}`);
      const { choices } = openRouterResponse.parse(await response.json());
      return JSON.parse(choices[0].message.content) as unknown;
    },
  };
}

export function serverAI(env: NodeJS.ProcessEnv = process.env): StudyAI | undefined {
  const openRouterKey = env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey) return openRouterAI(openRouterKey);

  const model = env.OLLAMA_MODEL?.trim();
  if (model) {
    const baseUrl = env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434';
    return {
      provider: 'ollama',
      async generate({ instructions, input, format, maxTokens, timeoutMs = 60_000 }) {
        const response = await fetch(new URL('/api/chat', baseUrl), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            model, stream: false, format,
            options: { temperature: 0, num_predict: maxTokens, ...(maxTokens > 4000 && { num_ctx: 8192 }) },
            messages: [
              { role: 'system', content: instructions },
              { role: 'user', content: JSON.stringify(input) },
            ],
          }),
        });
        if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`);
        const { message } = chatMessage.parse(await response.json());
        return JSON.parse(message.content) as unknown;
      },
    };
  }

  const { OPENAI_MODEL: openAIModel, OPENAI_API_KEY: apiKey } = env;
  if (!openAIModel || !apiKey) return;
  const client = new OpenAI({ apiKey, maxRetries: 0 });
  return {
    provider: 'openai',
    async generate({ name, instructions, input, format, maxTokens, timeoutMs = 12_000 }) {
      const response = await client.responses.create({
        model: openAIModel, store: false, max_output_tokens: maxTokens,
        instructions, input: JSON.stringify(input),
        text: { format: { type: 'json_schema', name, strict: true, schema: format } },
      }, { timeout: timeoutMs });
      return JSON.parse(response.output_text) as unknown;
    },
  };
}
