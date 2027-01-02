const MAX_IMAGE_CHARS = 1_400_000;
// JSON のキーや空白も含めた本文の上限。
export const MAX_VISION_BODY_BYTES = MAX_IMAGE_CHARS + 1024;

const invalid = { ok: false, code: 'invalid_request' };
const tooLarge = { ok: false, code: 'payload_too_large' };
const mimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

function matchesImageType(bytes, mimeType) {
  if (mimeType === 'image/jpeg') return bytes.startsWith('\xff\xd8\xff');
  if (mimeType === 'image/png') return bytes.startsWith('\x89PNG\r\n\x1a\n');
  return bytes.startsWith('RIFF') && bytes.startsWith('WEBP', 8);
}

export function validateVisionBody(body) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return invalid;
  }
  if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).length !== 2) return invalid;
  const { kind, image } = parsed;
  if ((kind !== 'receipt' && kind !== 'fridge') || !image || typeof image !== 'object'
    || Object.keys(image).length !== 2) return invalid;
  const { mimeType, data } = image;
  if (!mimeTypes.has(mimeType) || typeof data !== 'string') return invalid;
  if (data.length > MAX_IMAGE_CHARS) return tooLarge;
  if (data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/u.test(data)) return invalid;

  let bytes;
  try {
    bytes = atob(data);
  } catch {
    return invalid;
  }
  if (bytes.length < 8 || bytes.length > 2_000_000 || !matchesImageType(bytes, mimeType)) return invalid;
  return { ok: true, kind, image };
}
