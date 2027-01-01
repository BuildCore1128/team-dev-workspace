const invalid = { ok: false };

export function validateBody(body, maxMessageChars = 200) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return invalid;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalid;
  if (typeof parsed.message !== 'string' || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(parsed.message)) {
    return invalid;
  }
  const message = parsed.message.trim();
  if (!message || [...message].length > maxMessageChars) return invalid;

  const entries = parsed.history === undefined ? [] : parsed.history;
  if (!Array.isArray(entries) || entries.length > 6 || entries.length % 2) return invalid;
  const history = [];
  let total = 0;
  for (const [index, entry] of entries.entries()) {
    const role = index % 2 === 0 ? 'user' : 'model';
    if (entry?.role !== role || typeof entry.text !== 'string') return invalid;
    const length = [...entry.text].length;
    total += length;
    if (length < 1 || length > 1200 || total > 4800) return invalid;
    history.push({ role, text: entry.text });
  }
  return { ok: true, message, history };
}
