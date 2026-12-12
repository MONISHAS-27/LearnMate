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
  provider: 'openai' | 'ollama';
  generate(request: StructuredRequest): Promise<unknown>;
}

const ollamaResponse = z.object({ message: z.object({ content: z.string() }) });

export function serverAI(env: NodeJS.ProcessEnv = process.env): StudyAI | undefined {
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
            options: { temperature: 0, num_predict: maxTokens },
            messages: [
              { role: 'system', content: instructions },
              { role: 'user', content: JSON.stringify(input) },
            ],
          }),
        });
        if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`);
        const { message } = ollamaResponse.parse(await response.json());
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
