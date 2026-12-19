import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { AnthropicProvider } from './anthropic.provider.js';

/** The real SDK on a fake network: checks what would be sent to the API. */
function provider(...answers: { status?: number; body: object }[]) {
  const sent: Record<string, any>[] = [];
  const client = new Anthropic({
    apiKey: 'test',
    maxRetries: 0,
    fetch: (_url, init) => {
      sent.push(JSON.parse(init!.body as string) as Record<string, any>);
      const { status = 200, body } = answers.shift()!;
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    },
  });
  return { ai: new AnthropicProvider(client), sent };
}

const message = (text: string, stop_reason = 'end_turn') => ({
  body: {
    id: 'msg',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content: [{ type: 'text', text }],
    stop_reason,
    usage: {
      input_tokens: 5000,
      output_tokens: 1000,
      cache_read_input_tokens: 2000,
      cache_creation_input_tokens: 0,
    },
  },
});

const request = {
  model: 'claude-haiku-5-5',
  instructions: 'Corrige.',
  context: 'Barème',
  images: [Buffer.from('page 1'), Buffer.from('page 2')],
  task: 'Voici la copie.',
  schema: z.object({ points: z.number() }),
};

describe('AnthropicProvider', () => {
  it('sends the cached scheme first, then the photos, and returns typed data with its cost', async () => {
    const { ai, sent } = provider(message('{"points": 3}'));
    const reply = await ai.read(request);

    expect(reply).toMatchObject({
      outcome: 'ok',
      value: { points: 3 },
      // 5000 × 0.10 + 1000 × 0.50 + 2000 × 0.01
      usage: { model: 'claude-haiku-5-5', costMicroUsd: 1020 },
    });
    const body = sent[0]!;
    expect(body.system[1]).toEqual({
      type: 'text',
      text: 'Barème',
      cache_control: { type: 'ephemeral' },
    });
    expect(
      body.messages[0].content.map((b: { type: string }) => b.type),
    ).toEqual(['image', 'image', 'text']);
    expect(body.output_config.format).toMatchObject({
      type: 'json_schema',
      schema: { type: 'object', required: ['points'] },
    });
  });

  it.each([
    ['refused', message('', 'refusal')],
    ['truncated', message('{"points": ', 'max_tokens')],
    ['invalid', message('{"points": "trois"}')],
    ['invalid', message('Je ne peux pas lire la copie.')],
  ])(
    'reports an answer that is %s, still with its cost',
    async (outcome, m) => {
      const { ai } = provider(m);
      const reply = await ai.read(request);
      expect(reply.outcome).toBe(outcome);
      expect(reply.usage.costMicroUsd).toBe(1020);
    },
  );

  it.each([
    [529, true],
    [429, true],
    [401, false],
    [400, false],
  ])(
    'tells whether a %i error is worth retrying',
    async (status, retryable) => {
      const { ai } = provider({
        status,
        body: { type: 'error', error: { type: 'x', message: 'x' } },
      });
      await expect(ai.read(request)).rejects.toMatchObject({ retryable });
    },
  );
});
