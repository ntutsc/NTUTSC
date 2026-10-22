const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cloud = require('../cloud-delivery.js');

const KEY = 'a'.repeat(64);
const OTHER_KEY = 'b'.repeat(64);
const ACCOUNT = 'ntut_sc@mail.ntut.edu.tw';
const FOLDER = 'https://drive.google.com/drive/folders/meeting_123';
class FormDataRecorder {
  constructor() { this.parts = []; }
  append(...part) { this.parts.push(part); }
}
function response(body, status = 200) {
  return { status, ok: status >= 200 && status < 300, async json() { return body; } };
}
function harness(handler = () => response({ ok: true, status: 'sent', fingerprint: KEY })) {
  const calls = [], timers = [], cleared = [];
  const client = cloud.createClient({
    FormData: FormDataRecorder,
    fetch: async (url, options) => { calls.push({ url, options }); return handler(url, options); },
    setTimeout: (callback, delay) => { const timer = { callback, delay }; timers.push(timer); return timer; },
    clearTimeout: timer => cleared.push(timer)
  });
  return { client, calls, timers, cleared };
}
function makePackage(materialCount = 1) {
  const docs = Array.from({ length: 6 }, (_, index) => ({
    name: `${index + 1}-會議文件.docx`, blob: new Blob([`document ${index + 1}`], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
  }));
  const materials = Array.from({ length: materialCount }, (_, index) => ({
    name: `附件-${index + 1}.pdf`, blob: new Blob([`material ${index + 1}`], { type: 'application/pdf' })
  }));
  const describe = file => ({ name: file.name, size: file.blob.size, mime: file.blob.type, sha256: 'c'.repeat(64) });
  return {
    fingerprint: KEY,
    files: [...docs, ...materials],
    dispatchPayload: {
      schema: 'meeting-dispatch-request', version: 1, idempotencyKey: KEY,
      requestedAccount: ACCOUNT, meetingName: '學生議會會議', reference: 'SC-115001',
      to: [ACCOUNT], cc: ['participant@example.com'], bcc: [], subject: '會議六寶與資料', bodyText: '請查收。',
      documents: docs.map(describe), materials: materials.map(describe)
    }
  };
}
function setBlob(packaged, index, blob, name = packaged.files[index].name) {
  packaged.files[index] = { name, blob };
  const descriptors = [...packaged.dispatchPayload.documents, ...packaged.dispatchPayload.materials];
  Object.assign(descriptors[index], { name, size: blob.size });
}

test('UMD loading and client creation do not fetch or initiate delivery', () => {
  let fetches = 0;
  const context = vm.createContext({ Blob, URL, FormData: FormDataRecorder, fetch() { fetches++; }, AbortController, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../cloud-delivery.js'), 'utf8'), context);
  assert.equal(typeof context.MeetingCloudDelivery.createClient, 'function');
  context.MeetingCloudDelivery.createClient();
  const { calls } = harness();
  assert.equal(fetches, 0);
  assert.equal(calls.length, 0);
});

test('only configured, signed-in, connected authorized school account may send', () => {
  const ready = { configured: true, signedIn: true, connected: true, canSend: true, account: ACCOUNT };
  assert.equal(cloud.accountStatus(ready).canSend, true);
  assert.equal(cloud.accountStatus({ ...ready, account: ACCOUNT.toUpperCase() }).canSend, true);
  for (const patch of [
    { configured: false }, { signedIn: false }, { connected: false }, { canSend: false },
    { account: 'other@mail.ntut.edu.tw' }, { account: ` ${ACCOUNT}` },
    { configured: 'true' }, { signedIn: 1 }, { connected: 'true' }, { canSend: 'true' }
  ]) assert.equal(cloud.accountStatus({ ...ready, ...patch }).canSend, false, JSON.stringify(patch));
  assert.equal(cloud.accountStatus(null).canSend, false);
});

test('account state uses fixed authentication routes and whitelists server response fields', () => {
  const state = cloud.accountStatus({
    configured: true, signedIn: true, connected: true, canSend: true, account: ACCOUNT,
    requiredAccount: 'attacker@example.com', signInUrl: 'https://attacker.example/login', connectUrl: '//attacker.example/connect',
    accessToken: 'secret-access', refreshToken: 'secret-refresh', message: '已連結'
  });
  assert.equal(state.requiredAccount, ACCOUNT);
  assert.equal(state.signInUrl, '/signin-with-chatgpt?return_to=/');
  assert.equal(state.connectUrl, '/api/google/connect');
  assert.equal(state.message, '已連結');
  assert.equal('accessToken' in state, false);
  assert.equal('refreshToken' in state, false);
  assert.equal(cloud.accountStatus({ error: { message: '尚未設定' } }).message, '尚未設定');
});

test('GET connection status is read-only on fixed same-origin endpoint', async () => {
  const h = harness(() => response({ configured: true, signedIn: true, connected: true, canSend: true, account: ACCOUNT }));
  const status = await h.client.status();
  assert.equal(status.canSend, true);
  assert.equal(h.calls.length, 1);
  const { url, options } = h.calls[0];
  assert.equal(url, '/api/google/status');
  assert.equal(options.method, 'GET');
  assert.equal(options.credentials, 'same-origin');
  assert.equal(options.cache, 'no-store');
  assert.deepEqual(options.headers, { Accept: 'application/json' });
  assert.equal('body' in options, false);
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(h.timers[0].delay, 30000);
  assert.deepEqual(h.cleared, h.timers);
});

const diagnosticEndpoints = () => ['TOKEN','PROFILE','DRIVE','GMAIL'].map(endpoint=>({endpoint,reachable:true,httpStatus:endpoint==='TOKEN'?400:401,category:'http_response'}));

test('diagnostics use one empty-body same-origin POST with a short bounded wait and never dispatch mail',async()=>{
  const h=harness(()=>response({ok:true,endpoints:diagnosticEndpoints()}));
  assert.equal(h.calls.length,0);const result=await h.client.diagnostics();
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].url,'/api/google/diagnostics');assert.equal(h.calls[0].options.method,'POST');
  assert.equal(h.calls[0].options.credentials,'same-origin');assert.equal(h.calls[0].options.cache,'no-store');assert.equal('body' in h.calls[0].options,false);
  assert.deepEqual(h.calls[0].options.headers,{Accept:'application/json'});assert.equal(h.timers[0].delay,30000);assert.equal(result.ok,true);
  assert.deepEqual(result.services.map(item=>item.service),['token','profile','drive','gmail']);
  assert.ok(result.services.every(item=>item.reachable&&item.category===''));
});

test('diagnostics normalize only the four fixed services and whitelist fields without provider details',()=>{
  const result=cloud.diagnosticsResult({ok:true,endpoints:[...diagnosticEndpoints().reverse(),{endpoint:'UNKNOWN_PRIVATE_VALUE',reachable:true,httpStatus:200,category:'http_response'}],accessToken:'SECRET',message:'SECRET'});
  assert.equal(result.ok,true);assert.equal(result.services.length,4);assert.deepEqual(result.services.map(item=>item.service),['token','profile','drive','gmail']);
  assert.deepEqual(Object.keys(result.services[0]),['service','reachable','httpStatus','category']);assert.doesNotMatch(JSON.stringify(result),/SECRET|UNKNOWN_PRIVATE_VALUE|endpoint/);
  const services=diagnosticEndpoints().map(({endpoint,...item})=>({service:endpoint.toLowerCase(),...item,category:''}));
  assert.equal(cloud.diagnosticsResult({ok:true,services}).ok,true);
});

test('diagnostics classify actual backend transport errors and preserve partial rows with an unsuccessful overall result',()=>{
  const endpoints=diagnosticEndpoints();endpoints[0]={endpoint:'TOKEN',reachable:false,httpStatus:null,category:'network_or_runtime',errorName:'TypeError',stage:'TOKEN'};endpoints[1]={endpoint:'PROFILE',reachable:false,httpStatus:null,category:'timeout'};
  const result=cloud.diagnosticsResult({ok:true,endpoints});assert.equal(result.ok,false);assert.equal(result.services[0].category,'network');assert.equal(result.services[1].category,'timeout');assert.equal(result.services[2].reachable,true);
  assert.doesNotMatch(JSON.stringify(result),/errorName|stage|TypeError/);
  assert.equal(cloud.diagnosticsResult({ok:false,endpoints}).services.length,4);
});

test('unexpected redirects are reachable but remain abnormal and cannot report overall readiness',()=>{
  const endpoints=diagnosticEndpoints();endpoints[0]={endpoint:'TOKEN',reachable:true,httpStatus:302,category:'unexpected_redirect',location:'https://private.example/SECRET'};
  const result=cloud.diagnosticsResult({ok:true,endpoints});assert.equal(result.ok,false);assert.equal(result.services[0].reachable,true);assert.equal(result.services[0].category,'redirect');assert.equal(result.services[0].httpStatus,302);assert.doesNotMatch(JSON.stringify(result),/location|private|SECRET/);
});

test('diagnostics reject coercions, invalid response numbers and unknown categories rather than claiming all clear',()=>{
  const result=cloud.diagnosticsResult({ok:true,services:[{service:'token',reachable:'true',httpStatus:'200',category:''},{service:'profile',reachable:true,httpStatus:Infinity,category:'<script>'},{service:'drive',reachable:true,httpStatus:99,category:'network'},{service:'gmail',reachable:true,httpStatus:600,category:''}]});
  assert.equal(result.ok,false);assert.equal(result.services[0].reachable,false);assert.ok(result.services.every(item=>item.httpStatus===null));assert.equal(result.services[1].category,'runtime');assert.equal(cloud.diagnosticsResult({ok:'true',endpoints:diagnosticEndpoints()}).ok,false);
  assert.equal(cloud.diagnosticsResult({ok:true,endpoints:diagnosticEndpoints().slice(0,3)}).ok,false);
});

test('diagnostic authentication and service errors use fixed safe messages, not arbitrary response text',()=>{
  for(const error of ['SIGN_IN_REQUIRED',{code:'SIGN_IN_REQUIRED',message:'SECRET'}]){
    const result=cloud.diagnosticsResult({ok:false,error,message:'SECRET'},401);assert.equal(result.errorCode,'SIGN_IN_REQUIRED');assert.match(result.message,/先登入網站/);assert.equal(result.services.length,0);assert.doesNotMatch(JSON.stringify(result),/SECRET/);
  }
  for(const error of ['PRIVATE_TOKEN_VALUE','__proto__',{code:'PRIVATE_TOKEN_VALUE'}]){
    const result=cloud.diagnosticsResult({error,message:'SECRET'},503);assert.equal(result.errorCode,'');assert.match(result.message,/無法取得檢查結果/);assert.equal(typeof result.message,'string');assert.doesNotMatch(JSON.stringify(result),/SECRET|PRIVATE_TOKEN_VALUE/);
  }
});

test('diagnostics network and malformed JSON errors propagate once without automatic retries or dispatch calls',async()=>{
  for(const handler of [()=>{throw new TypeError('SECRET');},()=>({status:200,ok:true,json:async()=>{throw new Error('SECRET');}})]){
    const h=harness(handler);await assert.rejects(h.client.diagnostics());assert.equal(h.calls.length,1);assert.equal(h.calls[0].url,'/api/google/diagnostics');assert.equal(h.calls.filter(item=>item.url==='/api/google/dispatch').length,0);
  }
});

test('lookup validates key before GET and uses one fixed same-origin request', async () => {
  const h = harness(() => response({ ok: true, status: 'sent', fingerprint: KEY, folderUrl: FOLDER, messageId: 'gmail-123' }));
  for (const key of ['', null, 'A'.repeat(64), 'a'.repeat(63), `${KEY}&other=1`]) await assert.rejects(h.client.lookup(key), /識別碼/);
  assert.equal(h.calls.length, 0);
  const result = await h.client.lookup(KEY);
  assert.equal(result.status, 'sent');
  assert.equal(result.folderUrl, FOLDER);
  assert.equal(result.messageId, 'gmail-123');
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, `/api/google/dispatch/status?key=${KEY}`);
  assert.equal(h.calls[0].options.method, 'GET');
  assert.equal(h.calls[0].options.credentials, 'same-origin');
  assert.equal(h.calls[0].options.cache, 'no-store');
});

test('POST uploads exact manifest followed by ordered six Word documents and selected materials', async () => {
  const h = harness(), packaged = makePackage(2), progress = [];
  const result = await h.client.dispatch(packaged, { onProgress: value => progress.push(value) });
  assert.equal(result.status, 'sent');
  assert.equal(h.calls.length, 1);
  const { url, options } = h.calls[0];
  assert.equal(url, '/api/google/dispatch');
  assert.equal(options.method, 'POST');
  assert.equal(options.credentials, 'same-origin');
  assert.equal(options.cache, 'no-store');
  assert.deepEqual(options.headers, { Accept: 'application/json' });
  assert.equal('Content-Type' in options.headers, false, 'FormData boundary belongs to the browser');
  assert.ok(options.body instanceof FormDataRecorder);
  assert.deepEqual(options.body.parts[0], ['manifest', JSON.stringify(packaged.dispatchPayload)]);
  assert.deepEqual(options.body.parts.slice(1), packaged.files.map(file => ['files', file.blob, file.name]));
  assert.equal(progress.length, 1);
  assert.equal(progress[0].stage, 'uploading');
  assert.equal('percent' in progress[0], false, 'do not invent upload percentages');
  assert.equal(h.timers[0].delay, 600000);
  assert.deepEqual(h.cleared, h.timers);
});

test('a package with exactly six documents and no material is valid', async () => {
  const h = harness();
  assert.equal((await h.client.dispatch(makePackage(0))).status, 'sent');
  assert.equal(h.calls[0].options.body.parts.length, 7);
});

test('six verified PDFs are uploaded separately while original Word and attachment filenames stay intact', async()=>{
  const packaged=makePackage(),h=harness();
  packaged.pdfFiles=packaged.files.slice(0,6).map(f=>({name:f.name.replace('.docx','.pdf'),blob:new Blob(['%PDF-1.7 embedded fonts'],{type:'application/pdf'})}));
  packaged.dispatchPayload.pdfFontPolicy='DFKai-SB+TimesNewRoman-v1';
  packaged.dispatchPayload.preparedPdfs=packaged.pdfFiles.map(f=>({name:f.name,size:f.blob.size}));
  await h.client.dispatch(packaged);
  assert.deepEqual(h.calls[0].options.body.parts.filter(p=>p[0]==='pdfs'),packaged.pdfFiles.map(f=>['pdfs',f.blob,f.name]));
  packaged.pdfFiles[0].name='wrong.pdf';
  await assert.rejects(h.client.dispatch(packaged),/PDF 與清單不符/);
  assert.equal(h.calls.length,1);
});

test('invalid, mismatched, or foreign-account package is rejected before POST', async () => {
  const h = harness();
  const candidates = [null, {}, makePackage(), makePackage(), makePackage(), makePackage()];
  candidates[2].fingerprint = 'A'.repeat(64);
  candidates[3].dispatchPayload.idempotencyKey = OTHER_KEY;
  candidates[4].dispatchPayload.requestedAccount = 'other@mail.ntut.edu.tw';
  candidates[5].dispatchPayload.requestedAccount = ACCOUNT.toUpperCase();
  for (const packaged of candidates) await assert.rejects(h.client.dispatch(packaged), /識別碼或指定帳號/);
  assert.equal(h.calls.length, 0);
});

test('manifest must contain arrays, all six documents, and a matching file count', async () => {
  const h = harness();
  const invalid = [makePackage(), makePackage(), makePackage(), makePackage(), makePackage()];
  delete invalid[0].dispatchPayload.documents;
  invalid[1].dispatchPayload.materials = {};
  invalid[2].dispatchPayload.documents.pop();
  invalid[3].files.pop();
  invalid[4].files = {};
  for (const packaged of invalid) await assert.rejects(h.client.dispatch(packaged), /不完整/);
  assert.equal(h.calls.length, 0);
});

test('more than one hundred additional materials is rejected before POST', async () => {
  const h = harness();
  await assert.rejects(h.client.dispatch(makePackage(101)), /不完整/);
  assert.equal(h.calls.length, 0);
});

test('file names, Blob identity, sizes, and order must agree with the manifest', async () => {
  const h = harness();
  const invalid = [makePackage(), makePackage(), makePackage(), makePackage()];
  invalid[0].files[0].name = 'different.docx';
  invalid[1].files[0].blob = { size: invalid[1].dispatchPayload.documents[0].size };
  invalid[2].dispatchPayload.documents[0].size += 1;
  [invalid[3].files[0], invalid[3].files[1]] = [invalid[3].files[1], invalid[3].files[0]];
  for (const packaged of invalid) await assert.rejects(h.client.dispatch(packaged), /檔案與清單不符/);
  for (const name of ['../unsafe.docx', 'folder\\unsafe.docx', 'bad\rname.docx', 'bad\nname.docx']) {
    const packaged = makePackage();
    setBlob(packaged, 0, packaged.files[0].blob, name);
    await assert.rejects(h.client.dispatch(packaged), /檔案與清單不符/);
  }
  assert.equal(h.calls.length, 0);
});

test('a file above ten MB is rejected before upload', async () => {
  const h = harness(), packaged = makePackage();
  setBlob(packaged, 0, new Blob([new Uint8Array(10 * 1024 * 1024 + 1)]));
  await assert.rejects(h.client.dispatch(packaged), /檔案與清單不符/);
  assert.equal(h.calls.length, 0);
});

test('total binary payload above twenty-eight MB is rejected before upload', async () => {
  const h = harness(), packaged = makePackage();
  const large = new Blob([new Uint8Array(10 * 1024 * 1024)]);
  for (let index = 0; index < 3; index++) setBlob(packaged, index, large);
  await assert.rejects(h.client.dispatch(packaged), /超過 28 MB/);
  assert.equal(h.calls.length, 0);
});

test('network interruption produces uncertain result with exactly one POST and no automatic lookup or retry', async () => {
  const h = harness(() => { throw new Error('network disconnected'); });
  const result = await h.client.dispatch(makePackage());
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].options.method, 'POST');
  assert.equal(result.status, 'uncertain');
  assert.equal(result.safeToRetry, false);
  assert.equal(result.fingerprint, KEY);
  assert.match(result.message, /查詢結果.*勿重複寄送/);
  assert.deepEqual(h.cleared, h.timers);
});

test('unparseable POST JSON is uncertain and never automatically rePOSTed', async () => {
  const h = harness(() => ({ status: 502, ok: false, async json() { throw new SyntaxError('HTML gateway failure'); } }));
  const result = await h.client.dispatch(makePackage());
  assert.equal(result.status, 'uncertain');
  assert.equal(result.safeToRetry, false);
  assert.equal(h.calls.length, 1);
});

test('POST timeout aborts the one request and reports uncertainty without retry', async () => {
  let expire;
  const calls = [], cleared = [];
  const client = cloud.createClient({
    FormData: FormDataRecorder, timeoutMs: 25,
    setTimeout: callback => { expire = callback; return 'timer'; }, clearTimeout: value => cleared.push(value),
    fetch: (url, options) => {
      calls.push({ url, options });
      return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    }
  });
  const pending = client.dispatch(makePackage());
  expire();
  const result = await pending;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.signal.aborted, true);
  assert.equal(result.status, 'uncertain');
  assert.equal(result.safeToRetry, false);
  assert.deepEqual(cleared, ['timer']);
});

test('GET network and JSON errors propagate without dispatching or retries', async () => {
  const h = harness(() => { throw new Error('offline'); });
  await assert.rejects(h.client.status(), /offline/);
  await assert.rejects(h.client.lookup(KEY), /offline/);
  assert.deepEqual(h.calls.map(call => call.options.method), ['GET', 'GET']);
  const bad = harness(() => ({ status: 200, async json() { throw new SyntaxError('bad JSON'); } }));
  await assert.rejects(bad.client.lookup(KEY), /未回傳可確認/);
  assert.equal(bad.calls.length, 1);
});

for (const [phase, expected, safeToRetry] of [
  ['sent', 'sent', false], ['processing', 'processing', false], ['archiving', 'processing', false],
  ['send_pending', 'uncertain', false], ['send_uncertain', 'uncertain', false],
  ['failed', 'failed', true], ['archived', 'archived', true], ['unexpected', 'uncertain', false]
]) {
  test(`server ${phase} result maps to ${expected} and preserves retry safety`, async () => {
    const h = harness(() => response({ ok: true, status: phase, fingerprint: KEY, safeToRetry: true }));
    const result = await h.client.lookup(KEY);
    assert.equal(result.status, expected);
    assert.equal(result.phase, phase);
    assert.equal(result.safeToRetry, safeToRetry);
  });
}

test('retry is disallowed unless the server explicitly marks failed or archived safe', () => {
  for (const phase of ['failed', 'archived']) {
    for (const safeToRetry of [undefined, false, 'true', 1]) {
      assert.equal(cloud.dispatchResult({ ok: false, status: phase, fingerprint: KEY, safeToRetry }, KEY, 409).safeToRetry, false);
    }
  }
  assert.equal(cloud.dispatchResult({ ok: false, status: 'sent', fingerprint: KEY }, KEY, 500).status, 'uncertain');
});

test('404 is not found and does not authorize retry by itself', async () => {
  const h = harness(() => response({ ok: false, status: 'failed', safeToRetry: true }, 404));
  const result = await h.client.lookup(KEY);
  assert.equal(result.status, 'not_found');
  assert.equal(result.safeToRetry, false);
});

test('fingerprint mismatch suppresses claimed delivery success and all result links', async () => {
  const h = harness(() => response({ ok: true, status: 'sent', fingerprint: OTHER_KEY, folderUrl: FOLDER, messageId: 'wrong-message', safeToRetry: true }));
  const result = await h.client.lookup(KEY);
  assert.equal(result.fingerprint, KEY);
  assert.equal(result.status, 'uncertain');
  assert.equal(result.safeToRetry, false);
  assert.equal(result.folderUrl, undefined);
  assert.equal(result.messageId, undefined);
  assert.match(result.message, /識別碼不符/);
});

test('only valid HTTPS Google Drive folder URLs can be returned', () => {
  assert.equal(cloud.folderURL(FOLDER), FOLDER);
  assert.equal(cloud.folderURL('https://drive.google.com/drive/u/1/folders/shared-id/'), 'https://drive.google.com/drive/u/1/folders/shared-id/');
  for (const url of [
    'javascript:alert(1)', 'http://drive.google.com/drive/folders/123', '//drive.google.com/drive/folders/123',
    'https://attacker.example/drive/folders/123', 'https://drive.google.com.attacker.example/drive/folders/123',
    'https://user:password@drive.google.com/drive/folders/123', 'https://drive.google.com/file/d/123',
    'https://drive.google.com/drive/folders/123/extra', 'https://drive.google.com/drive/folders/', 'https://drive.google.com:444/drive/folders/123', null
  ]) assert.equal(cloud.folderURL(url), '', String(url));
  assert.equal(cloud.dispatchResult({ status: 'sent', folderUrl: 'https://attacker.example' }, KEY, 200).folderUrl, '');
});

test('nested state, error messages, delivery metadata and finite millisecond timestamps normalize without secrets', () => {
  const result = cloud.dispatchResult({
    ok: true, error: { message: '上層訊息' }, accessToken: 'secret',
    state: {
      status: 'sent', fingerprint: KEY, folderUrl: FOLDER, messageId: 'gmail-123',
      sentAt: 1792108800000, updatedAt: 1792108800123, duplicate: true, deliveryMode: 'drive_link',
      error: { message: '內層訊息' }, refreshToken: 'secret-refresh'
    }
  }, KEY, 200);
  assert.equal(result.status, 'sent');
  assert.equal(result.sentAt, new Date(1792108800000).toISOString());
  assert.equal(result.updatedAt, new Date(1792108800123).toISOString());
  assert.equal(result.duplicate, true);
  assert.equal(result.deliveryMode, 'drive_link');
  assert.equal(result.message, '上層訊息');
  assert.equal('accessToken' in result, false);
  assert.equal('refreshToken' in result, false);
  assert.equal(cloud.dispatchResult({ state: { status: 'failed', error: { message: '內層錯誤' } } }, KEY, 500).message, '內層錯誤');
  assert.equal(cloud.dispatchResult({ status: 'failed', error: { message: '上層錯誤' } }, KEY, 500).message, '上層錯誤');
  assert.equal(cloud.dispatchResult({ status: 'failed', message: '直接訊息' }, KEY, 500).message, '直接訊息');
});

test('invalid numeric timestamps are empty and unsupported delivery modes default to attachments', () => {
  for (const value of [NaN, Infinity, -Infinity, Number.MAX_VALUE]) {
    const result = cloud.dispatchResult({ status: 'sent', sentAt: value, updatedAt: value, deliveryMode: 'unsafe' }, KEY, 200);
    assert.equal(result.sentAt, '');
    assert.equal(result.updatedAt, '');
    assert.equal(result.deliveryMode, 'attachments');
  }
  const iso = '2026-10-16T01:20:30.000Z';
  assert.equal(cloud.dispatchResult({ status: 'sent', sentAt: iso }, KEY, 200).sentAt, iso);
});

test('browser timeout functions retain their Window receiver during status checks', async () => {
  const calls = [];
  const context = vm.createContext({
    __windowTimerOwner: true, URL, Blob, FormData, AbortController,
    fetch: async () => response({ configured:true, signedIn:false, message:'請登入' }),
    setTimeout: function () { assert.equal(this.__windowTimerOwner, true, 'Window.setTimeout requires its original receiver'); calls.push('start'); return 1; },
    clearTimeout: function () { assert.equal(this.__windowTimerOwner, true, 'Window.clearTimeout requires its original receiver'); calls.push('clear'); },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'cloud-delivery.js'), 'utf8'), context);
  const result = await context.MeetingCloudDelivery.status();
  assert.equal(result.configured, true);
  assert.equal(result.canSend, false);
  assert.deepEqual(calls, ['start', 'clear']);
});
