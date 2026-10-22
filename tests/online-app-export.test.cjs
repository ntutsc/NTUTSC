const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const functions = source.slice(source.indexOf('  async function checkNativeExport()'), source.indexOf('  function setProject('));

function setup(generate, available = true, protocol = 'https:') {
  const nodes = Object.fromEntries(['nativeExportStatus', 'downloadDocx', 'downloadAllDocx'].map(id => [id, { textContent: '', disabled: false }]));
  const downloads = [], toasts = [], values = { meetingName: '測試會議', resolutions: [{ text: '先前決議', status: 'pending' }], stamps: [{ png: 'data:image/png;base64,example' }] };
  let flushCount = 0;
  const engine = { available: () => available, generate };
  const context = { Blob, window: { MeetingNativeDocx: engine }, MeetingNativeDocx: engine, location: { protocol },
    $: id => nodes[id], flushResolutionSync: () => { flushCount++; }, documentData: () => values,
    MeetingDocuments: { types: [{ id: 'notice', label: '會議通知' }] },
    filename: label => values.meetingName + '_' + label,
    toast: (message, error) => toasts.push({ message, error }), download: (blob, name) => downloads.push({ blob, name }),
    fetch: () => { throw new Error('Meeting data must not be sent to an export API'); }
  };
  vm.createContext(context); vm.runInContext(functions, context);
  return { context, nodes, downloads, toasts, values, flushCount: () => flushCount };
}

test('online Word export downloads the local engine Blob and snapshots pending data', async () => {
  let release, received;
  const wait = new Promise(resolve => { release = resolve; });
  const blob = new Blob(['DOCX fixture'], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  const app = setup(async (type, data) => { received = { type, data }; await wait; return blob; });
  const job = app.context.downloadNative('notice');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.nodes.downloadDocx.disabled, true);
  assert.equal(app.nodes.downloadAllDocx.disabled, true);
  app.values.meetingName = '稍後編輯'; app.values.resolutions[0].text = '稍後變更';
  release(); await job;
  assert.equal(received.type, 'notice');
  assert.equal(received.data.resolutions[0].text, '先前決議');
  assert.equal(received.data.resolutions[0].status, 'pending');
  assert.equal(received.data.stamps[0].png, 'data:image/png;base64,example');
  assert.equal(app.downloads[0].blob, blob);
  assert.equal(app.downloads[0].name, '測試會議_會議通知.docx');
  assert.equal(app.flushCount(), 1);
  assert.equal(app.nodes.downloadDocx.disabled, false);
  assert.equal(app.nodes.downloadAllDocx.disabled, false);
});

test('online six-document export retains the ZIP output', async () => {
  const blob = new Blob(['ZIP fixture'], { type: 'application/zip' });
  const app = setup(async type => { assert.equal(type, 'all'); return blob; });
  await app.context.downloadNative('all');
  assert.equal(app.downloads[0].blob, blob);
  assert.equal(app.downloads[0].name, '測試會議_原公版六寶.zip');
  assert.match(app.nodes.nativeExportStatus.textContent, /六份 Word/);
});

test('unavailable engine and downloaded HTML explain recovery without requesting an API', async () => {
  for (const app of [setup(() => assert.fail('must not generate'), false), setup(() => assert.fail('must not generate'), true, 'file:')]) {
    await app.context.downloadNative('notice');
    assert.equal(app.downloads.length, 0);
    assert.equal(app.toasts[0].error, true);
    assert.match(app.toasts[0].message, /重新整理|線上網站/);
  }
});

test('engine failures or empty output reenable both export controls', async () => {
  for (const generate of [async () => { throw new Error('原公版下載失敗，請確認網路後重試。'); }, async () => new Blob([])]) {
    const app = setup(generate);
    await app.context.downloadNative('notice');
    assert.equal(app.downloads.length, 0);
    assert.equal(app.nodes.downloadDocx.disabled, false);
    assert.equal(app.nodes.downloadAllDocx.disabled, false);
    assert.equal(app.toasts.at(-1).error, true);
    assert.match(app.nodes.nativeExportStatus.textContent, /重試/);
  }
});
