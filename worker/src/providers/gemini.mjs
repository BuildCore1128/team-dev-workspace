const unavailable = { ok: false, code: 'ai_unavailable' };
const noAnswer = { ok: false, code: 'ai_no_answer' };
const timeout = { ok: false, code: 'ai_timeout' };

function tokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function createGeminiProvider(config, fetch) {
  return { generateStructured, generateChat: options => generateStructured({ ...options, chat: true }) };

  async function generateStructured(options) {
    const controller = new AbortController();
    let timer;
    const deadline = new Promise(resolve => {
      timer = setTimeout(() => {
        resolve(timeout);
        controller.abort();
      }, Math.min(config.timeoutMs, 2_147_483_647));
    });
    try {
      return await Promise.race([deadline, generate(options, controller.signal)]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function generate({ system, user, chat, history, schema, image, maxOutputTokens, temperature }, signal) {
    const model = image ? config.visionModel ?? config.model : config.model;
    const parts = image ? [{ inlineData: image }, { text: user }] : [{ text: user }];
    let envelope;
    try {
      const response = await fetch(`${config.apiBase}/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': config.apiKey },
        redirect: 'manual',
        signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: chat
            ? [...history, { role: 'user', text: user }].map(({ role, text }) => ({ role, parts: [{ text }] }))
            : [{ role: 'user', parts }],
          generationConfig: chat ? { maxOutputTokens, temperature } : { responseMimeType: 'application/json', responseJsonSchema: schema, maxOutputTokens, temperature },
        }),
      });
      if (!response.ok || response.redirected) return unavailable;
      try {
        envelope = await response.json();
      } catch (error) {
        if (error instanceof SyntaxError) return noAnswer;
        throw error;
      }
    } catch {
      return unavailable;
    }

    const usageMetadata = envelope?.usageMetadata;
    const usage = {
      inputTokens: tokenCount(usageMetadata?.promptTokenCount),
      outputTokens: tokenCount(usageMetadata?.candidatesTokenCount) + tokenCount(usageMetadata?.thoughtsTokenCount),
    };
    config.onUsage?.(usage);
    const candidate = envelope?.candidates?.[0];
    if (!chat && (envelope?.promptFeedback?.blockReason !== undefined || candidate?.finishReason !== 'STOP')) return noAnswer;
    const answerParts = candidate?.content?.parts;
    const text = Array.isArray(answerParts)
      ? answerParts.map(part => typeof part?.text === 'string' ? part.text : '').join('')
      : '';
    if (!text.trim() || text.includes(config.apiKey)) return noAnswer;
    if (chat) return { ok: true, text, model, provider: 'gemini', usage };
    let data;
    try {
      data = JSON.parse(text);
      // JSON のエスケープで分けられた鍵も、デコード後に検査する。
      const decoded = JSON.stringify(data);
      if (decoded.includes(JSON.stringify(config.apiKey).slice(1, -1))) return noAnswer;
      if (image && decoded.includes(image.data)) return noAnswer;
    } catch {
      return noAnswer;
    }
    return { ok: true, data, model, provider: 'gemini', usage };
  }
}
