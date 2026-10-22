const test = require('node:test');
const assert = require('node:assert/strict');
const stamps = require('../stamps.js');

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7X0AAAAASUVORK5CYII=';

test('印章還原只接受有限大小的 PNG，拒絕 SVG、遠端網址與偽裝內容', () => {
  assert.deepEqual(stamps.pngDimensions(png), { width: 1, height: 1 });
  for (const dataUrl of [
    'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    'https://example.com/stamp.png',
    'data:image/png;base64,PHN2Zz48L3N2Zz4=',
    png + '<script>',
    png.replace('image/png', 'image/jpeg')
  ]) assert.equal(stamps.pngDimensions(dataUrl), null, dataUrl);
  assert.deepEqual(stamps.sanitize([{ dataUrl: 'data:image/svg+xml,<svg></svg>' }, { dataUrl: png, role: 'chair' }]).map(seal => seal.role), ['chair']);
});

test('印章還原限制數量、重複識別碼與樣式值，並使用公版對應的簽章欄位', () => {
  const result = stamps.sanitize(Array.from({ length: 12 }, (_, index) => ({
    id: 'repeated', name: '主席', dataUrl: png, role: index === 0 ? 'procedure' : 'chair',
    widthMm: 1000, offsetX: -100, offsetY: 100, rotation: 360, opacity: .01,
    ...(index === 1 ? { documents: ['notice', 'notice', 'establishment', 'bad'] } : {})
  })));
  assert.equal(result.length, 9);
  assert.equal(new Set(result.map(seal => seal.id)).size, 9);
  assert.deepEqual(result[0].documents, ['establishment', 'proposal', 'resolutions']);
  assert.deepEqual(result[1].documents, ['notice', 'establishment']);
  assert.deepEqual([result[0].widthMm, result[0].offsetX, result[0].offsetY, result[0].rotation, result[0].opacity], [60, -15, 15, 30, .3]);
  assert.deepEqual(stamps.sanitize([{ dataUrl: png, role: 'secretary' }])[0].documents, ['minutes']);
  assert.deepEqual(stamps.sanitize([{ dataUrl: png, role: 'cosigner3' }])[0].documents, ['establishment', 'proposal']);
  assert.deepEqual(stamps.sanitize([{ dataUrl: png, role: 'chair', documents: [] }])[0].documents, []);
  assert.equal(stamps.sanitize([{ dataUrl: png, role: 'inject', name: '' }])[0].role, 'chair');
});

test('白底去除保留彩色印章與半透明像素，且不修改原始資料', () => {
  const source = { width: 4, height: 1, data: new Uint8ClampedArray([
    255, 255, 255, 255,  // white background
    240, 240, 240, 255,  // a soft edge
    250, 210, 210, 180,  // pale red ink stays coloured
    15, 15, 15, 100     // existing transparent dark ink
  ]) };
  const original = [...source.data];
  const output = stamps.processPixels(source, { removeWhite: true, threshold: 225, crop: false });
  assert.deepEqual([...source.data], original);
  assert.equal(output.data[3], 0);
  assert.equal(output.data[7], 128);
  assert.deepEqual([...output.data.slice(8, 12)], [250, 210, 210, 180]);
  assert.equal(output.data[15], 100);
});

test('裁切透明留白保留印章邊界，空白圖片回報可理解的錯誤', () => {
  const data = new Uint8ClampedArray(20 * 16 * 4);
  for (let y = 7; y < 9; y++) for (let x = 8; x < 11; x++) data.set([190, 20, 30, 255], (y * 20 + x) * 4);
  const cropped = stamps.processPixels({ width: 20, height: 16, data }, { crop: true });
  assert.equal(cropped.width, 7);
  assert.equal(cropped.height, 6);
  assert.equal(cropped.data[(2 * 7 + 2) * 4 + 3], 255);
  assert.equal(cropped.data[3], 0);
  assert.throws(() => stamps.processPixels({ width: 1, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255]) }, { removeWhite: true }), /沒有可見印章/);
  assert.throws(() => stamps.processPixels({ width: 0, height: 1, data: [] }, {}), /尺寸或像素/);
});

test('轉紅色印泥保留墨跡濃淡並產生透明背景', () => {
  const output = stamps.processPixels({ width: 3, height: 1, data: new Uint8ClampedArray([
    0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255
  ]) }, { redInk: true });
  assert.deepEqual([...output.data.slice(0, 4)], [183, 30, 37, 255]);
  assert.deepEqual([...output.data.slice(4, 8)], [183, 30, 37, 127]);
  assert.deepEqual([...output.data.slice(8, 12)], [183, 30, 37, 0]);
});
