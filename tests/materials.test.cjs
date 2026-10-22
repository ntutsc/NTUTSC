const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('../vendor/jszip.min.js');
const materials = require('../materials.js');

function file(name, body, type = 'application/octet-stream') {
  const blob = new Blob([body], { type });
  return { id: name, name, type, size: blob.size, purpose: '討論資料', blob };
}
function upload(name, size) { return { name, size, arrayBuffer: async () => new ArrayBuffer(0) }; }

test('batch limits account for retained files and accept later small files after a rejection', () => {
  const existing = [{ name: '原資料', size: 20 * 1024 * 1024 }];
  const large = upload('過大.pdf', 11 * 1024 * 1024), medium = upload('空間不足.pdf', 6 * 1024 * 1024), small = upload('簡報.pdf', 2 * 1024 * 1024);
  const result = materials.validateBatch(existing, [large, medium, small]);
  assert.deepEqual(result.accepted, [small]); assert.equal(result.rejected.length, 2);
  assert.match(result.rejected[0].message, /10 MB/); assert.match(result.rejected[1].message, /25 MB/);
  assert.equal(result.totalBytes, 22 * 1024 * 1024); assert.equal(result.count, 2);
  assert.equal(existing.length, 1);
});

test('batch validation enforces file count, permits empty files and rejects forged sizes', () => {
  assert.equal(materials.validateBatch([], [upload('空白.txt', 0)]).accepted.length, 1);
  assert.equal(materials.validateBatch([], [upload('無效.txt', -1), upload('無效2.txt', Infinity), { name: '假附件', size: 2 }]).rejected.length, 3);
  const full = Array.from({ length: 100 }, () => ({ size: 0 }));
  assert.match(materials.validateBatch(full, [upload('多一份.txt', 1)]).rejected[0].message, /100/);
});

test('mail selection defaults to available originals and preserves explicit exclusions', () => {
  const keep = file('通知資料.txt', 'content'), excluded = { ...file('內部.txt', 'private'), selectedForMail: false };
  const missing = { id: 'missing', name: '遺失.pdf', size: 20 };
  assert.deepEqual(materials.selected([keep, excluded, missing]), [keep]);
  const state = materials.summary([keep, excluded, missing]);
  assert.equal(state.count, 3); assert.equal(state.available, 2); assert.equal(state.missing, 1); assert.equal(state.selectedCount, 1); assert.equal(state.selectedBytes, keep.blob.size);
});

test('active document types are excluded from preview even if their MIME claims an image', () => {
  for (const item of [{ name: 'malicious.html', type: 'image/png' }, { name: '標章.svg', type: 'image/svg+xml' }, { name: 'script.js', type: 'text/plain' }, { name: 'photo.png', type: 'text/html' }]) assert.equal(materials.previewKind(item), '');
  assert.equal(materials.previewKind({ name: '會議資料.pdf', type: '' }), 'pdf');
  assert.equal(materials.previewKind({ name: '說明.docx', type: '' }), '');
});

test('text preview keeps markup as text without executing or converting it to HTML', async () => {
  const source = '<img src=x onerror=alert(1)>\n<script>danger()</script>\n會議資料';
  const data = await materials.previewData(file('會議資料.txt', source, 'text/plain'));
  assert.deepEqual(data, { kind: 'text', text: source });
  await assert.rejects(materials.previewData(file('大型.txt', 'a'.repeat(materials.limits.textPreviewBytes + 1), 'text/plain')), /1 MB/);
});

test('preview checks real PDF and raster image headers and returns restricted MIME blobs', async () => {
  const pdf = await materials.previewData(file('資料.pdf', '%PDF-1.7\nexample', 'application/octet-stream'));
  assert.equal(pdf.kind, 'pdf'); assert.equal(pdf.blob.type, 'application/pdf');
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  const image = await materials.previewData(file('圖片.png', pngBytes));
  assert.equal(image.kind, 'image'); assert.equal(image.blob.type, 'image/png');
  await assert.rejects(materials.previewData(file('偽造.pdf', '<html>attack</html>', 'application/pdf')), /內容與格式不符/);
  await assert.rejects(materials.previewData(file('偽造.png', '<svg onload=alert(1)>', 'image/png')), /內容與格式不符/);
  await assert.rejects(materials.previewData({ name: '遺失.txt' }), /原檔未保留/);
});

test('rendered list escapes hostile names, IDs and labels and exposes only local file actions', () => {
  const item = { ...file('<img onerror="bad()">.txt', '文字', 'text/plain'), id: '" onclick="bad()', purpose: '<script>attack</script>' };
  const output = materials.renderList([item]);
  assert.doesNotMatch(output, /<img|<script|"\s+onclick=/); assert.match(output, /&lt;img/); assert.match(output, /data-preview-file=/);
  assert.match(output, /納入寄送附件/); assert.match(output, /原檔已保留/); assert.match(output, /<option selected>附件<\/option>/);
  const missing = materials.renderList([{ ...item, blob: null }]);
  assert.match(missing, /原檔遺失/); assert.doesNotMatch(missing, /data-preview-file=/); assert.match(missing, /disabled/);
  assert.match(materials.renderList([]), /尚無會議附件/);
});

test('ZIP contains selected originals, keeps binary bytes and assigns safe unique names', async () => {
  const items = [file('../../report.txt', '第一份'), file('REPORT.TXT', '第二份'), file('report.txt', '第三份'), file('CON.txt', '保留名稱'), file('印章.png', new Uint8Array([1, 2, 3, 0, 255]), 'image/png')];
  const zipBlob = await materials.createZip(items, { JSZip });
  assert.equal(zipBlob.type, 'application/zip');
  const zip = await JSZip.loadAsync(await zipBlob.arrayBuffer());
  const names = Object.keys(zip.files);
  assert.deepEqual(names, ['_.._report.txt', 'REPORT.TXT', 'report (2).txt', '_CON.txt', '印章.png', '附件清單.txt']);
  assert.equal(await zip.file('_.._report.txt').async('string'), '第一份');
  assert.equal(await zip.file('REPORT.TXT').async('string'), '第二份');
  assert.equal(await zip.file('report (2).txt').async('string'), '第三份');
  assert.deepEqual(await zip.file('印章.png').async('uint8array'), new Uint8Array([1, 2, 3, 0, 255]));
  assert.match(await zip.file('附件清單.txt').async('string'), /用途：討論資料/);
  assert.equal(names.some(name => name.includes('/') || name.includes('\\')), false);
});

test('ZIP manifest avoids collisions and incomplete or over-limit exports report errors', async () => {
  const zipBlob = await materials.createZip([file('附件清單.txt', '原始內容')], { JSZip });
  const zip = await JSZip.loadAsync(await zipBlob.arrayBuffer());
  assert.equal(await zip.file('附件清單 (2).txt').async('string'), '原始內容');
  await assert.rejects(materials.createZip([], { JSZip }), /勾選/);
  await assert.rejects(materials.createZip([{ name: '遺失原檔' }], { JSZip }), /原檔不完整/);
  await assert.rejects(materials.createZip([file('過大.bin', new Uint8Array(materials.limits.fileBytes + 1))], { JSZip }), /大小限制/);
});

test('archive names cannot create paths or Windows reserved devices', () => {
  for (const name of ['../../secret', 'folder\\file.txt', 'NUL', 'COM1.pdf', 'LPT9.txt', '\u0000', '...']) {
    const output = materials.archiveName(name);
    assert.doesNotMatch(output, /[\/\\\x00]/); assert.notEqual(output, ''); assert.doesNotMatch(output, /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i);
  }
});
