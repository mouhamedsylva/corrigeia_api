import type { z } from 'zod';

export interface AiRequest<T> {
  model: string;
  /** Instructions, identical from one call to the next. */
  instructions: string;
  /** Also identical for a whole class (the marking scheme): cached by the provider. */
  context: string;
  /** JPEG photos, in page order. */
  images: readonly Buffer[];
  task: string;
  /** Shape of the expected answer. */
  schema: z.ZodType<T>;
}

/** What one call consumed. */
export interface AiUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costMicroUsd: number | null;
  durationMs: number;
}

/**
 * - `invalid`: the answer does not have the expected shape;
 * - `refused`: the model declined to answer;
 * - `truncated`: the answer was cut before its end.
 */
export type AiReply<T> =
  | { outcome: 'ok'; value: T; usage: AiUsage }
  | { outcome: 'invalid' | 'refused' | 'truncated'; usage: AiUsage };

/** The call itself failed: no answer at all. */
export class AiUnavailableError extends Error {
  constructor(
    message: string,
    /** Worth trying again later (network, overload), or not (bad credentials). */
    readonly retryable: boolean,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Reads photos and answers with structured data. One implementation per AI vendor. */
export abstract class AiProvider {
  abstract readonly enabled: boolean;
  abstract read<T>(request: AiRequest<T>): Promise<AiReply<T>>;
}

export class DisabledAiProvider extends AiProvider {
  readonly enabled = false;
  read<T>(): Promise<AiReply<T>> {
    return Promise.reject(new AiUnavailableError('AI is disabled', false));
  }
}
