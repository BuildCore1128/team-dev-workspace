import { createGeminiProvider } from './gemini.mjs';

export function createProvider(config, fetch) {
  if (config.provider === 'gemini') return createGeminiProvider(config, fetch);
  throw new Error('Unsupported AI provider');
}
