import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IMAGE_MODELS, apiRequest, composeRequest, extractImages, makeImageBody, pixelSize, resolveImageModel } from '../src/image-api.mjs';

const garment = { name: 'garment.png', blob: new Blob(['garment'], { type: 'image/png' }) };
const reference = { name: 'pose.png', blob: new Blob(['pose'], { type: 'image/png' }) };

test('new image model IDs pass through and retired settings open with the default', () => {
  assert.deepEqual(IMAGE_MODELS, ['gpt-image-flash', 'gpt-image-pro', 'gpt-image-ultra']);
  for (const model of IMAGE_MODELS) {
    assert.equal(resolveImageModel(model), model);
    assert.equal(JSON.parse(makeImageBody({ model }).body).model, model);
  }
  assert.equal(resolveImageModel('gpt-image-2.6-sunburst'), 'gpt-image-pro');
});

test('virtual try-on preserves role order and uses multipart edits', () => {
  const input = composeRequest({ clothing: [garment], details: [], reference, description: '自然光', garmentInfo: { type: '外套' }, modelInfo: {}, mode: 'upload', removeWatermark: true });
  assert.deepEqual(input.images, [reference, garment]);
  assert.match(input.prompt, /图片 1：拍摄参考图/);
  assert.match(input.prompt, /图片 2：目标服装图/);
  assert.match(input.prompt, /水印/);
  const { operation, body, headers } = makeImageBody({ ...input, model: 'gpt-image-test', count: 2, size: pixelSize('3:4', '2K'), quality: 'medium' });
  assert.equal(operation, 'edits');
  assert.deepEqual(headers, {});
  assert.deepEqual(body.getAll('image').map(file => file.name), ['pose.png', 'garment.png']);
  assert.equal(body.get('n'), '2');
  assert.equal(body.get('size'), '1536x2048');
});

test('every reference job prioritizes the designated model and garment before the shoot reference', () => {
  const modelImage = { ...reference, name: 'model.png' };
  const detail = { ...garment, name: 'detail.png' };
  const nextReference = { ...reference, name: 'pose-2.png' };
  const shared = { clothing: [garment], details: [detail], modelImage, description: '', garmentInfo: {}, modelInfo: {} };
  for (const pose of [reference, nextReference]) {
    const input = composeRequest({ ...shared, reference: pose, mode: 'upload' });
    assert.deepEqual(input.images, [modelImage, garment, detail, pose]);
    assert.match(input.prompt, /^生成结果中的人物必须是图片 1 的指定模特/);
    assert.match(input.prompt, /目标服装的款式以图片 2为准/);
    assert.match(input.prompt, /图片 4：拍摄参考图。沿用其姿态.*忽略图中人物的脸.*目标服装所覆盖部位的衣物/);
    const { body } = makeImageBody({ ...input, model: 'gpt-image-pro', count: 2, size: '1536x2048', quality: 'medium' });
    assert.deepEqual(body.getAll('image').map(file => file.name), [modelImage.name, garment.name, detail.name, pose.name]);
  }

  const auto = composeRequest({ ...shared, mode: 'auto', design: { platform: '淘宝', composition: '全身图', background: '白底图' } });
  assert.deepEqual(auto.images, [modelImage, garment, detail]);
  assert.match(auto.prompt, /图片 1：指定模特身份图/);
});

test('system reference generation sends JSON and handles both image result formats', () => {
  const request = makeImageBody({ model: 'gpt-image-test', prompt: '白底影棚', count: 1, size: 'auto', quality: 'medium' });
  assert.equal(request.operation, 'generations');
  assert.equal(request.headers['Content-Type'], 'application/json');
  assert.equal(JSON.parse(request.body).n, 1);
  assert.deepEqual(extractImages({ result: { data: [{ url: 'https://example.test/image.png' }, { b64_json: 'aW1hZ2U=' }] } }), ['https://example.test/image.png', 'data:image/png;base64,aW1hZ2U=']);
});

test('requests use the supplied key and redact keys from provider errors', async context => {
  const fetch = context.mock.method(globalThis, 'fetch', async (_url, _options) => new Response(JSON.stringify({ error: { message: 'Rejected test-key' } }), { status: 401 }));
  await assert.rejects(apiRequest('/images/edits', 'test-key', { method: 'POST' }), { status: 401, message: 'Rejected [已隐藏]' });
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/images/edits');
  assert.equal(fetch.mock.calls[0].arguments[1].headers.Authorization, 'Bearer test-key');
});
