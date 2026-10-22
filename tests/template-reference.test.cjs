const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const references = require('../template-reference.js');
const scriptPath = path.join(__dirname, '../template-reference.js');
const expected = ['notice', 'signin', 'establishment', 'proposal', 'resolutions', 'minutes'];

test('五張原稿與公開清潔簽到參考圖保留明確來源與完整影像', () => {
  assert.deepEqual(Object.keys(references), expected);
  const imageHashes = new Set();
  for (const id of expected) {
    const reference = references[id];
    const originalName = id === 'signin' ? reference.originalSourceName : reference.sourceName;
    assert.match(originalName, /^SC-1900xx 114年 會議名稱 .+\.pdf$/);
    const source = fs.readFileSync(path.join(__dirname, '../../../會議六寶公版', originalName));
    const sourceHash = crypto.createHash('sha256').update(source).digest('hex');
    if (id === 'signin') {
      const metadata = JSON.parse(fs.readFileSync(path.join(__dirname, '../templates/metadata.json'), 'utf8')).templates.signin;
      const cleanPdf = fs.readFileSync(path.join(__dirname, '../../../tmp/personnel_20261015/signin-public-clean.pdf'));
      const cleanPng = fs.readFileSync(path.join(__dirname, '../../../tmp/personnel_20261015/signin-public-clean.png'));
      assert.equal(reference.publicSanitized, true);
      assert.match(reference.label, /範例個資已清除/);
      assert.match(reference.sourceName, /範例個資已清除/);
      assert.equal(reference.originalPdfSha256, sourceHash);
      assert.equal(reference.pdfSha256, crypto.createHash('sha256').update(cleanPdf).digest('hex'));
      assert.equal(reference.renderedFromDocxSha256, metadata.sha256);
      assert.equal(reference.imageDataUrl, 'data:image/png;base64,' + cleanPng.toString('base64'));
      assert.notEqual(reference.pdfSha256, sourceHash);
    } else {
      assert.match(reference.label, /原始範本/);
      assert.equal(reference.pdfSha256, sourceHash, id);
      const originalReferences = require('../../../meeting-studio/template-reference.js');
      assert.deepEqual(reference, originalReferences[id], id + ' original reference must remain unchanged');
    }
    assert.match(reference.imageDataUrl, /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/);
    const png = Buffer.from(reference.imageDataUrl.split(',')[1], 'base64');
    assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    assert.ok(png.readUInt32BE(16) >= 990, id);
    assert.ok(png.readUInt32BE(20) >= 1400, id);
    assert.ok(png.length < 250000, id);
    imageHashes.add(crypto.createHash('sha256').update(png).digest('hex'));
  }
  assert.equal(imageHashes.size, 6);
});

test('內嵌圖片模組小於 2 MiB，可在一般瀏覽器載入而不產生 script 結束標籤', () => {
  const script = fs.readFileSync(scriptPath, 'utf8');
  assert.ok(Buffer.byteLength(script, 'utf8') <= 2 * 1024 * 1024);
  assert.ok(!script.toLowerCase().includes('</script'));
  const context = vm.createContext({});
  vm.runInContext(script, context);
  assert.deepEqual(Object.keys(context.MeetingTemplateReferences), expected);
  for (const id of expected) assert.equal(context.MeetingTemplateReferences[id].pdfSha256, references[id].pdfSha256);
});
