import { SYSTEM_INSTRUCTION } from './prompt.mjs';
import { createProvider } from './providers/index.mjs';

export async function askGemini(config, { message, history }, fetch) {
  const result = await createProvider(config, fetch).generateChat({
    system: SYSTEM_INSTRUCTION, user: message, history, maxOutputTokens: 600, temperature: 0.6,
  });
  if (!result.ok) return { code: result.code };
  const chars = [...result.text];
  return { reply: chars.length <= 1200 ? result.text : chars.slice(0, 1199).join('') + '…' };
}
