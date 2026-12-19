import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import {
  type AiReply,
  AiProvider,
  type AiRequest,
  AiUnavailableError,
  type AiUsage,
} from './ai-provider.js';
import { costMicroUsd } from './pricing.js';

const MAX_OUTPUT_TOKENS = 16_000;
const TIMEOUT_MS = 120_000;

/** Claude, with structured outputs and prompt caching. */
export class AnthropicProvider extends AiProvider {
  readonly enabled = true;

  constructor(private readonly client: Anthropic) {
    super();
  }

  /** Without a key, the SDK uses the local credentials (`ant auth login`). */
  static create(apiKey: string | undefined): AnthropicProvider {
    return new AnthropicProvider(
      new Anthropic({ ...(apiKey ? { apiKey } : {}), timeout: TIMEOUT_MS }),
    );
  }

  async read<T>(request: AiRequest<T>): Promise<AiReply<T>> {
    const startedAt = Date.now();
    const message = await this.send(request);
    const tokens = {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
    };
    const usage: AiUsage = {
      ...tokens,
      model: message.model,
      costMicroUsd: costMicroUsd(message.model, tokens),
      durationMs: Date.now() - startedAt,
    };

    if (message.stop_reason === 'refusal') return { outcome: 'refused', usage };
    if (message.stop_reason === 'max_tokens') {
      return { outcome: 'truncated', usage };
    }
    const text = message.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
    const parsed = request.schema.safeParse(parseJson(text));
    return parsed.success
      ? { outcome: 'ok', value: parsed.data, usage }
      : { outcome: 'invalid', usage };
  }

  private async send<T>(request: AiRequest<T>) {
    try {
      return await this.client.beta.messages.create({
        model: request.model,
        max_tokens: MAX_OUTPUT_TOKENS,
        // A wrongly declined request is served by the model's default
        // substitute; ignored by models without one.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        // Same prefix for every copy of a class, so it is read from the cache.
        system: [
          { type: 'text', text: request.instructions },
          {
            type: 'text',
            text: request.context,
            cache_control: { type: 'ephemeral' },
          },
        ],
        messages: [
          {
            role: 'user',
            content: [
              ...request.images.map((image) => ({
                type: 'image' as const,
                source: {
                  type: 'base64' as const,
                  media_type: 'image/jpeg' as const,
                  data: image.toString('base64'),
                },
              })),
              { type: 'text' as const, text: request.task },
            ],
          },
        ],
        output_config: { format: zodOutputFormat(request.schema) },
      });
    } catch (error) {
      throw new AiUnavailableError(
        error instanceof Error ? error.message : String(error),
        isRetryable(error),
        { cause: error },
      );
    }
  }
}

function isRetryable(error: unknown): boolean {
  if (error instanceof Anthropic.APIConnectionError) return true;
  if (error instanceof Anthropic.APIError) {
    const status = error.status as number | undefined;
    return (
      status === undefined || status === 408 || status === 429 || status >= 500
    );
  }
  return false;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
