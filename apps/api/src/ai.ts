import OpenAI from 'openai';
import { z } from 'zod';

export interface StructuredRequest {
  name: string;
  instructions: string;
  input: object;
  format: Record<string, unknown>;
  maxTokens: number;
  timeoutMs?: number | null;
}

export interface StudyAI {
  provider: 'openai' | 'ollama' | 'openrouter' | 'nvidia';
  generate(request: StructuredRequest): Promise<unknown>;
}

const chatMessage = z.object({ message: z.object({ content: z.string() }) });
const hostedChatResponse = z.object({
  choices: z.array(chatMessage.extend({ finish_reason: z.string().nullish() })).min(1),
});
const ollamaResponse = chatMessage.extend({ done_reason: z.string().optional() });
const errorResponse = z.object({ error: z.object({ code: z.number().int().min(400).max(599) }) });
const museFreeModel = 'meta/muse-ember-1.1:free';
const defaultNvidiaModel = 'nvidia/nemotron-3.5-super-vl-120b-a12b';

class AIHttpError extends Error {
  constructor(readonly status: number) {
    super(`The AI service returned HTTP ${status}.`);
  }
}

class IncompleteAIResponse extends Error {}

export function invalidAIOutput(error: unknown) {
  return error instanceof IncompleteAIResponse || error instanceof z.ZodError || error instanceof SyntaxError;
}

function errorStatus(error: unknown) {
  return error instanceof AIHttpError || error instanceof OpenAI.APIError ? error.status : undefined;
}

export function aiTimedOut(error: unknown) {
  const status = errorStatus(error);
  return status === 408 || status === 504 || error instanceof OpenAI.APIConnectionTimeoutError ||
    (error instanceof Error && error.name === 'TimeoutError');
}

export function aiFailureMessage(provider: StudyAI['provider'], error: unknown) {
  const name = { openrouter: 'OpenRouter', ollama: 'Ollama', openai: 'OpenAI', nvidia: 'NVIDIA' }[provider];
  const status = errorStatus(error);
  if (status === 401 || status === 403) return `${name} declined access. Check your API key, expiration, and permissions.`;
  if (status === 402 || status === 429) return `${name} returned a credit or rate limit. Check the account and key limits before retrying.`;
  if (status === 410 && provider === 'nvidia') {
    return 'NVIDIA retired this model endpoint. Set NVIDIA_MODEL to an active model ID from NVIDIA Build and restart StudieBerry.';
  }
  if (status === 404) return `The selected model is unavailable on ${name}. Check that the configured model is active.`;
  if (aiTimedOut(error)) {
    return `${name} took too long to respond. Try again shortly.`;
  }
  if (invalidAIOutput(error)) return `${name} returned incomplete or invalid lesson data. Try again shortly.`;
  if (status) return `${name} returned HTTP ${status}. Check the model or provider status before retrying.`;
  return `StudieBerry could not reach ${name}. Check the connection to the AI service and try again.`;
}

async function readHostedChat(response: Response) {
  if (!response.ok) throw new AIHttpError(response.status);
  const body: unknown = await response.json();
  const upstreamError = errorResponse.safeParse(body);
  if (upstreamError.success) throw new AIHttpError(upstreamError.data.error.code);
  const { choices } = hostedChatResponse.parse(body);
  if (choices[0].finish_reason === 'length') throw new IncompleteAIResponse();
  const content = choices[0].message.content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(content);
  return JSON.parse(fenced?.[1] ?? content) as unknown;
}

function nvidiaAI(apiKey: string, model: string): StudyAI {
  return {
    provider: 'nvidia',
    async generate({ instructions, input, format, maxTokens, timeoutMs = 60_000 }) {
      const response = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: timeoutMs === null ? undefined : AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          max_tokens: maxTokens + 2048,
          messages: [
            { role: 'system', content: `${instructions}\nReturn only JSON following this schema:\n${JSON.stringify(format)}` },
            { role: 'user', content: JSON.stringify(input) },
          ],
        }),
      });
      return readHostedChat(response);
    },
  };
}

function openRouterAI(apiKey: string): StudyAI {
  return {
    provider: 'openrouter',
    async generate({ name, instructions, input, format, maxTokens, timeoutMs = 60_000 }) {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: timeoutMs === null ? undefined : AbortSignal.timeout(timeoutMs),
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
      return readHostedChat(response);
    },
  };
}

export function serverAI(env: NodeJS.ProcessEnv = process.env): StudyAI | undefined {
  const nvidiaKey = env.NVIDIA_API_KEY?.trim();
  if (nvidiaKey) return nvidiaAI(nvidiaKey, env.NVIDIA_MODEL?.trim() || defaultNvidiaModel);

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
          signal: timeoutMs === null ? undefined : AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            model, stream: false, format,
            options: { temperature: 0, num_predict: maxTokens, ...(maxTokens > 2000 && { num_ctx: 8192 }) },
            messages: [
              { role: 'system', content: instructions },
              { role: 'user', content: JSON.stringify(input) },
            ],
          }),
        });
        if (!response.ok) throw new AIHttpError(response.status);
        const { message, done_reason } = ollamaResponse.parse(await response.json());
        if (done_reason === 'length') throw new IncompleteAIResponse();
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
      }, timeoutMs === null ? undefined : { timeout: timeoutMs });
      if (response.status === 'incomplete') throw new IncompleteAIResponse();
      return JSON.parse(response.output_text) as unknown;
    },
  };
}
