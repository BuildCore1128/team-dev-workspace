(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ChatCore = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const COMMUNICATION_ERROR = '通信できませんでした。インターネットの接続を確認して、もう一度お試しください。';

  function validateQuestion(value) {
    const message = value.trim();
    if (!message) return { error: '質問を入力してください。' };
    if ([...message].length > 200) return { error: '質問は 200 文字までです。' };
    if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u.test(message)) {
      return { error: '入力を確認してください（質問は 1〜200 文字です）。' };
    }
    return { message };
  }

  function buildHistory(turns) {
    return turns.slice(-3).flatMap(({ message, reply }) => [
      { role: 'user', text: message },
      { role: 'model', text: reply },
    ]);
  }

  function buildRequest(message, turns) {
    const history = buildHistory(turns);
    const encoder = new TextEncoder();
    let body = JSON.stringify({ message, history });
    // The byte limit can be reached before the character limits. Drop complete turns.
    while (encoder.encode(body).byteLength > 16 * 1024 && history.length) {
      history.splice(0, 2);
      body = JSON.stringify({ message, history });
    }
    return body;
  }

  function parseResponse(raw, ok) {
    try {
      const data = JSON.parse(raw);
      const error = data?.error?.message;
      if (typeof error === 'string' && error.trim()) return { error };
      const { reply, usage } = data ?? {};
      const { dailyLimit, dailyRemaining } = usage ?? {};
      if (ok && typeof reply === 'string' && reply.trim() && [...reply].length <= 1200 &&
          Number.isInteger(dailyLimit) && dailyLimit > 0 && Number.isInteger(dailyRemaining) &&
          dailyRemaining >= 0 && dailyRemaining <= dailyLimit) {
        return { reply, usage: { dailyLimit, dailyRemaining } };
      }
    } catch {
      return { error: COMMUNICATION_ERROR };
    }
    return { error: COMMUNICATION_ERROR };
  }

  function formatReply(reply) {
    return reply.replaceAll('**', '');
  }

  function formatRemaining({ dailyLimit, dailyRemaining }) {
    return `今日はあと ${dailyRemaining} 回（1 日 ${dailyLimit} 回まで）`;
  }

  return { COMMUNICATION_ERROR, validateQuestion, buildHistory, buildRequest, parseResponse, formatReply, formatRemaining };
}));
