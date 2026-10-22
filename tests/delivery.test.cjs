const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const JSZip = require('../vendor/jszip.min.js');
if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
const delivery = require('../delivery.js');
const { environment, sample } = require('./native-docx-fixtures.cjs');

function material(id, name, content = 'original') {
  const blob = new Blob([content], { type: 'application/pdf' });
  return { id, name, purpose: '討論資料', size: blob.size, type: blob.type, blob };
}
function data() { return { meetingName: '測試會議', participants: [{ name: '王一', email: 'one@example.test', category: 'present' }], attachments: [material('a', '原始資料.pdf')] }; }

test('emails are validated without guesses, header injection, or display-name parsing', () => {
  assert.equal(delivery.normalizeEmail(' A+B@EXAMPLE.EDU.TW '), 'a+b@example.edu.tw');
  for (const value of ['', '王小明', '王小明 <a@example.test>', 'a@example.test\r\nBcc:b@example.test', 'a..b@example.test', 'a@-example.test', 'a@example..test', 'a@localhost', 'a@example.test,b@example.test', 'a@@example.test']) assert.equal(delivery.normalizeEmail(value), '', value);
});

test('all participants default to Cc and deduplicate without silently missing emails', () => {
  const recipients = delivery.collectRecipients([
    { name: '主席', email: 'A@example.test', category: 'present' },
    { name: '列席', email: 'observer@example.test', category: 'observer' },
    { name: '副本', email: 'copy@example.test', category: 'copy' },
    { name: '重複', email: 'a@example.test', category: 'copy' },
    { name: '未填', category: 'present' }, { name: '錯誤', email: 'invalid' },
    { name: '略過', deliveryEnabled: false }
  ], { cc: 'extra@example.test', bcc: ['COPY@example.test', 'hidden@example.test'] });
  assert.deepEqual(recipients.to, []);
  assert.deepEqual(recipients.cc, ['a@example.test', 'observer@example.test', 'copy@example.test', 'extra@example.test']);
  assert.deepEqual(recipients.bcc, ['hidden@example.test']);
  assert.equal(recipients.duplicates.length, 2); assert.equal(recipients.missing[0].name, '未填'); assert.equal(recipients.invalid[0].name, '錯誤');
});

test('an explicit primary To takes precedence while a Cc-only plan remains preparable', () => {
  const recipients = delivery.collectRecipients(data().participants, { to: 'ONE@example.test' });
  assert.deepEqual(recipients.to, ['one@example.test']); assert.deepEqual(recipients.cc, []);
  const plan = delivery.createPlan(data()); assert.deepEqual(plan.preview.to, []); assert.deepEqual(plan.preview.cc, ['one@example.test']); assert.equal(plan.canPrepare, true);
});

test('preparation requires actual recipients and original selected attachment bytes', () => {
  const value = data();
  assert.equal(delivery.createPlan(value, { completed: true }).status, 'not_connected');
  assert.equal(delivery.createPlan(value).canPrepare, true);
  assert.equal(delivery.createPlan({ ...value, participants: [{ name: '沒有地址' }] }).canPrepare, false);
  assert.equal(delivery.createPlan({ ...value, attachments: [{ id: 'a', name: '資料.pdf', size: 10 }] }).canPrepare, false);
  assert.equal(delivery.selectAttachments([{ id: 'missing', name: '未選資料', size: 1 }], []).length, 0);
  assert.throws(() => delivery.selectAttachments(value.attachments, ['removed']), /已不存在/);
  assert.throws(() => delivery.selectAttachments([{ ...value.attachments[0], size: 99 }]), /大小與原檔不符/);
  assert.equal(delivery.selectAttachments([{ ...value.attachments[0], type: 'application/pdf\r\nX-Injected: true' }])[0].type, 'application/octet-stream');
});

test('original attachment names survive duplicates and long Unicode names while archive paths remain distinct', () => {
  const long='會議附件'.repeat(45)+'.pdf';
  const selected=delivery.selectAttachments([material('a','資料.pdf'),material('b','資料.pdf'),material('c',long)]);
  assert.deepEqual(selected.map(item=>item.name),['資料.pdf','資料.pdf',long]);assert.equal(new Set(selected.map(item=>item.archivePath)).size,3);assert(selected[2].archivePath.endsWith(long));
  for(const name of ['../資料.pdf','..\\資料.pdf','x\r\nInjected:evil.pdf'])assert.throws(()=>delivery.selectAttachments([material('x',name)]),/原檔名/);
});

test('MIME expansion is bounded and oversized mail requires a real cloud-link workflow', () => {
  assert.equal(delivery.assessSize(1024).needsCloudLink, false);
  assert.equal(delivery.assessSize(14 * 1024 * 1024).needsCloudLink, true);
  assert.equal(delivery.assessSize(1024, 500).needsCloudLink, true);
  assert.equal(delivery.assessSize(1024, 100 * 1024 * 1024).encodedLimitBytes, 18 * 1024 * 1024);
  assert.throws(() => delivery.assessSize(-1), /大小無效/);
});

test('preview is plain text and statuses never claim an archive or email was delivered', () => {
  const plan = delivery.createPlan({ ...data(), dateTimeLabel: '115年10月15日 14:30', location: '會議室' }, { completed: true, connected: true, subject: '主旨\r\n錯誤標頭' });
  assert.match(plan.preview.bodyText, /115年10月15日 14:30/);
  assert.equal(plan.preview.subject, '主旨 錯誤標頭');
  assert.equal(plan.status, 'prepared'); assert.equal(plan.canSend, false); assert.equal(plan.automaticDispatch, false);
  assert.equal(delivery.completionState({ fingerprint: 'abc' }, { completed: true, fingerprint: 'abc' }).duplicate, true);
  assert.equal(delivery.completionState(null, { completed: false }).status, 'draft');
});

test('content fingerprints are stable across object key order and change with meaningful data', async () => {
  const first = await delivery.fingerprint({ subject: 'a', recipients: ['a@example.test'] });
  assert.equal(first, await delivery.fingerprint({ recipients: ['a@example.test'], subject: 'a' }));
  assert.notEqual(first, await delivery.fingerprint({ recipients: ['b@example.test'], subject: 'a' }));
});

test('package includes all six genuine source-derived DOCX and only selected original materials', async () => {
  const { api } = environment(), input = sample();
  input.participants = [{ name: '王一', email: 'one@example.test' }];
  input.attachments = [material('selected', '會議資料.pdf', 'exact original bytes'), { id: 'excluded', name: '未選附件.pdf', size: 1 }];
  const options = { attachmentIds: ['selected'], docxGenerator: api, JSZip, completed: true };
  const original = JSON.stringify({ ...input, attachments: input.attachments.map(({ blob, ...rest }) => rest) });
  const prepared = await delivery.buildPackage(input, options), zip = await JSZip.loadAsync(await prepared.blob.arrayBuffer());
  const documents = Object.keys(zip.files).filter(name => name.endsWith('.docx'));
  assert.equal(documents.length, 6); assert.equal(prepared.files.length, 7);
  const docx = await JSZip.loadAsync(await zip.file(documents[0]).async('uint8array'));
  assert.ok(docx.file('word/document.xml')); assert.ok(docx.file('[Content_Types].xml'));
  assert.equal(await zip.file('會議資料/會議資料.pdf').async('string'), 'exact original bytes');
  assert.equal(Object.keys(zip.files).some(name => /未選|專案|stamp/.test(name)), false);
  const manifest = JSON.parse(await zip.file('歸檔清單.json').async('string'));
  assert.equal(manifest.documents.length, 6); assert.equal(manifest.materials.length, 1);
  assert.doesNotMatch(JSON.stringify(manifest), /one@example.test|data:image|stamps/);
  assert.equal(prepared.plan.status, 'not_connected'); assert.equal(prepared.dispatchPayload.status, 'prepared');
  assert.equal(prepared.dispatchPayload.idempotencyKey, prepared.fingerprint);
  assert.equal(original, JSON.stringify({ ...input, attachments: input.attachments.map(({ blob, ...rest }) => rest) }));
  const again = await delivery.buildPackage(input, options); assert.equal(again.fingerprint, prepared.fingerprint);
  input.attachments[0] = material('selected', '會議資料.pdf', 'changed original bytes');
  assert.notEqual((await delivery.buildPackage(input, options)).fingerprint, prepared.fingerprint);
});

test('incomplete six-document generation fails rather than claiming ready', async () => {
  const zip = new JSZip(); zip.file('測試_會議通知.docx', 'incomplete');
  const blob = new Blob([await zip.generateAsync({ type: 'uint8array' })]);
  await assert.rejects(delivery.buildPackage(data(), { JSZip, docxGenerator: { generate: async () => blob } }), /未完整產生/);
});

test('editing during preparation cannot mix a later meeting into the completion snapshot', async () => {
  const { api } = environment(), value = data(); let release, captured;
  const wait = new Promise(resolve => { release = resolve; });
  const generator = { generate: async (kind, snapshot) => { captured = snapshot; await wait; return api.generate(kind, snapshot); } };
  const job = delivery.buildPackage(value, { JSZip, docxGenerator: generator });
  value.meetingName = '稍後修改'; value.participants[0].email = 'different@example.test'; value.attachments[0].name = '稍後修改.pdf';
  release(); const prepared = await job;
  assert.equal(captured.meetingName, '測試會議');
  assert.deepEqual(prepared.dispatchPayload.recipients.to, []);
  assert.deepEqual(prepared.dispatchPayload.recipients.cc, ['one@example.test']);
  assert.equal(prepared.manifest.meetingName, '測試會議');
  assert.equal(prepared.manifest.materials[0].originalName, '原始資料.pdf');
});
