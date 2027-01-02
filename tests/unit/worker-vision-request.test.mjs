import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateVisionBody } from '../../worker/src/vision/request.mjs';

const pictures = {
  'image/jpeg': btoa('\xff\xd8\xff\x01\x02\x03\x04\x05'),
  'image/png': btoa('\x89PNG\r\n\x1a\n'),
  'image/webp': btoa('RIFF\x04\x00\x00\x00WEBP'),
};
const image = { mimeType: 'image/jpeg', data: pictures['image/jpeg'] };
const input = { kind: 'receipt', image };
const validate = value => validateVisionBody(JSON.stringify(value));
const invalid = { ok: false, code: 'invalid_request' };

test('vision accepts both kinds and the three matching image signatures', () => {
  for (const kind of ['receipt', 'fridge']) {
    for (const [mimeType, data] of Object.entries(pictures)) {
      const value = { kind, image: { mimeType, data } };
      assert.deepEqual(validate(value), { ok: true, ...value });
    }
  }
});

test('vision rejects missing, extra and mistyped request keys', () => {
  for (const value of [
    null, [], 'receipt', { image }, { kind: 'receipt' }, { ...input, photos: [] },
    { ...input, kind: 'pantry' }, { ...input, kind: 1 }, { ...input, image: null }, { ...input, image: [] },
    { ...input, image: image.data }, { ...input, image: { data: image.data } },
    { ...input, image: { mimeType: image.mimeType } }, { ...input, image: { ...image, name: 'sample' } },
    { ...input, image: { ...image, data: 12 } }, { ...input, image: { ...image, mimeType: ['image/jpeg'] } },
  ]) assert.deepEqual(validate(value), invalid);
  assert.deepEqual(validateVisionBody('{'), invalid);
});

test('vision rejects undeclared formats and mismatched JPEG, PNG and WebP signatures', () => {
  for (const [mimeType, data] of Object.entries(pictures)) {
    for (const claimed of Object.keys(pictures).filter(type => type !== mimeType)) {
      assert.deepEqual(validate({ ...input, image: { mimeType: claimed, data } }), invalid);
    }
  }
  assert.deepEqual(validate({ ...input, image: { ...image, mimeType: 'image/gif' } }), invalid);
  assert.deepEqual(validate({ ...input, image: { mimeType: 'image/gif', data: pictures['image/webp'] } }), invalid);
  assert.deepEqual(validate({ ...input, image: { mimeType: 'image/webp', data: btoa('RIFF1234WAVE') } }), invalid);
  assert.deepEqual(validate({ ...input, image: { mimeType: 'image/webp', data: btoa('WAVE1234WEBP') } }), invalid);
  assert.deepEqual(validate({ ...input, image: { mimeType: 'image/png', data: btoa('\x89PNG\r\n\x1a\x00') } }), invalid);
});

test('vision rejects malformed base64, whitespace and a decoded image below eight bytes', () => {
  for (const data of [
    image.data.slice(0, -1), '=9j/AAECAwQF', image.data + '\r\n  ', '____',
    'data:image/jpeg;base64,' + image.data, btoa('\xff\xd8\xff1234'), '',
  ]) assert.deepEqual(validate({ ...input, image: { ...image, data } }), invalid);
});

test('vision enforces the inclusive 1,400,000-character base64 limit', () => {
  const bytes = Buffer.alloc(1_050_000);
  bytes.set([0xff, 0xd8, 0xff]);
  const data = bytes.toString('base64');
  assert.equal(data.length, 1_400_000);
  assert.equal(validate({ ...input, image: { ...image, data } }).ok, true);
  for (const oversized of [data + 'A', data + 'AAAA', data + 'A'.repeat(1_266_672)]) {
    assert.deepEqual(validate({ ...input, image: { ...image, data: oversized } }),
      { ok: false, code: 'payload_too_large' });
  }
});
