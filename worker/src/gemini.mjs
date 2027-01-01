import { SYSTEM_INSTRUCTION } from './prompt.mjs';

export async function askGemini(config, { message, history }, fetch) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      resolve({ code: 'ai_timeout' });
      controller.abort();
    }, Math.min(config.timeoutMs, 2_147_483_647));
  });

  try {
    return await Promise.race([timeout, generate()]);
  } finally {
    clearTimeout(timer);
  }

  async function generate() {
    let data;
    try {
      const response = await fetch(`${config.apiBase}/v1beta/models/${config.model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': config.apiKey },
        // workerd は既定で 'error' を拒否します。
        // 'manual' はリダイレクトを追跡せず、鍵のヘッダを別のホストに送りません。
        redirect: 'manual',
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
          contents: [...history, { role: 'user', text: message }]
            .map(({ role, text }) => ({ role, parts: [{ text }] })),
          generationConfig: { maxOutputTokens: 600, temperature: 0.6 },
        }),
      });
      if (!response.ok) return { code: 'ai_unavailable' };
      try {
        data = await response.json();
      } catch (error) {
        if (error instanceof SyntaxError) return { code: 'ai_no_answer' };
        throw error;
      }
    } catch {
      return { code: 'ai_unavailable' };
    }

    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map(part => typeof part?.text === 'string' ? part.text : '').join('')
      : '';
    if (!text.trim() || text.includes(config.apiKey)) return { code: 'ai_no_answer' };
    const chars = [...text];
    return { reply: chars.length <= 1200 ? text : chars.slice(0, 1199).join('') + '…' };
  }
}
