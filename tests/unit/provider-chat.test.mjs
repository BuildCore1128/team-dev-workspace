import test from 'node:test';
import assert from 'node:assert/strict';
import { recordTokens } from '../../worker/src/counters.mjs';
import { createProvider } from '../../worker/src/providers/index.mjs';

test('chat adapter preserves history and counts thought tokens without retaining text', async () => {
  const rows = new Map();
  const kv = { get: key => rows.get(key), put: (key, value) => rows.set(key, value) };
  const config = {
    provider: 'gemini', model: 'text', visionModel: 'image', timeoutMs: 1000,
    apiKey: crypto.randomUUID(), apiBase: 'https://example.invalid',
    onUsage: usage => recordTokens(kv, 'chat', usage, 0),
  };
  const provider = createProvider(config, async (url, options) => {
    assert.match(url, /models\/text:/);
    const body = JSON.parse(options.body);
    assert.deepEqual(body.contents.map(c => c.role), ['model', 'user']);
    assert.equal(body.generationConfig.responseMimeType, undefined);
    return Response.json({
      candidates: [{ content: { parts: [{ text: 'answer' }] } }],
      usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, thoughtsTokenCount: 1 },
    });
  });
  for (let i = 0; i < 2; i++) {
    const result = await provider.generateChat({ history: [{ role: 'model', text: 'previous' }], user: 'question' });
    assert.equal(result.text, 'answer');
  }
  assert.deepEqual([...rows], [['tokens:1969-12-31:chat', { calls: 2, inputTokens: 4, outputTokens: 8 }]]);
  recordTokens(kv, 'chat', { inputTokens: -1, outputTokens: 1 }, 0);
  recordTokens(kv, 'unknown', { inputTokens: 1, outputTokens: 1 }, 0);
  assert.equal(rows.size, 1);
  assert.equal([...rows.values()][0].calls, 2);
});
