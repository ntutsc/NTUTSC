const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const moduleReady = import(pathToFileURL(path.join(__dirname, '..', 'server', 'google-dispatch.mjs')).href);
const ACCOUNT = 'ntut_sc@mail.ntut.edu.tw';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const LABELS = ['會議通知', '會議簽到', '成會單', '提案單', '決議單', '會議記錄'];
const ROOT = '1hDR3srjnlMMPnJTB3h2e3oUp83EN1x8t';

class MemoryDB {
  constructor() { this.jobs = new Map(); this.roots = new Map(); this.folders = new Map(); this.events = []; this.reauthorized = false; this.connection = { id: 'school', user_id: 'site-owner', status: 'connected', access_token_ciphertext: 'original-access-ciphertext' }; }
  prepare(sql) { const db = this; return { bind(...args) { return {
    async first() {
      if (sql.startsWith('SELECT * FROM meeting_dispatch_jobs')) return structuredClone(db.jobs.get(args[0] + ':' + args[1]) || null);
      if (sql.startsWith('SELECT folder_id FROM google_dispatch_roots')) return structuredClone(db.roots.get(args[0]) || null);
      if (sql.startsWith('SELECT folder_id FROM meeting_archive_folders')) return structuredClone(db.folders.get(args[0] + ':' + args[1]) || null);
      throw new Error('Unsupported SELECT: ' + sql);
    },
    async all() {
      if (sql.startsWith('SELECT * FROM meeting_dispatch_jobs WHERE owner_id = ? ORDER BY')) return { results: [...db.jobs.values()].filter(row => row.owner_id === args[0]).sort((a, b) => Number(b.created_at) - Number(a.created_at) || b.fingerprint.localeCompare(a.fingerprint)).slice(args[2], args[2] + args[1]).map(row => structuredClone(row)) };
      throw new Error('Unsupported ALL: ' + sql);
    },
    async run() {
      if (sql.startsWith('INSERT OR IGNORE INTO meeting_dispatch_jobs')) {
        const columns = sql.match(/\(([^)]+)\) VALUES/)[1].split(',').map(value => value.trim()), row = Object.fromEntries(columns.map((column, index) => [column, args[index]])), key = row.owner_id + ':' + row.fingerprint;
        if (db.jobs.has(key)) return { meta: { changes: 0 } };
        db.jobs.set(key, row); db.events.push('job-created'); return { meta: { changes: 1 } };
      }
      if (sql.startsWith('INSERT OR IGNORE INTO google_dispatch_roots')) {
        if (db.roots.has(args[0])) return { meta: { changes: 0 } };
        db.roots.set(args[0], { owner_id: args[0], folder_id: args[1], created_at: args[2] }); return { meta: { changes: 1 } };
      }
      if (sql.startsWith('INSERT OR IGNORE INTO meeting_archive_folders')) { const key = args[0] + ':' + args[1]; if (db.folders.has(key)) return { meta: { changes: 0 } }; db.folders.set(key, { folder_id: args[2] }); return { meta: { changes: 1 } }; }
      if (sql.startsWith('UPDATE google_connections')) {
        const connection = db.connection;
        if (connection.id !== args[2] || connection.user_id !== args[3] || (sql.includes('AND status = ?') && connection.status !== args[4]) || (sql.includes('AND access_token_ciphertext = ?') && connection.access_token_ciphertext !== args[5])) return { meta: { changes: 0 } };
        connection.status = args[0]; connection.updated_at = args[1]; db.reauthorized = true; return { meta: { changes: 1 } };
      }
      if (sql.startsWith('UPDATE meeting_dispatch_jobs SET ')) {
        const assignments = sql.split(' SET ')[1].split(' WHERE ')[0].split(',').map(value => value.trim().split(' = ')[0]), rest = args.slice(assignments.length), key = rest[0] + ':' + rest[1], row = db.jobs.get(key);
        if (!row) return { meta: { changes: 0 } };
        if (sql.includes('status IN') && (!['archiving', 'archived', 'failed'].includes(row.status) || (row.lock_until != null && row.lock_until > rest[2] && row.lock_token !== rest[3]))) return { meta: { changes: 0 } };
        if (sql.includes("status = 'sent'") && (row.status !== 'sent' || (row.lock_until != null && row.lock_until > rest[2]))) return { meta: { changes: 0 } };
        if (sql.includes('AND plan_json = ?') && row.plan_json !== rest[2]) return { meta: { changes: 0 } };
        if (!sql.includes('status IN') && !sql.includes("status = 'sent'") && !sql.includes('AND plan_json = ?') && row.lock_token !== rest[2]) return { meta: { changes: 0 } };
        assignments.forEach((column, index) => { row[column] = args[index]; });
        if (assignments.includes('status')) db.events.push('status:' + row.status);
        return { meta: { changes: 1 } };
      }
      throw new Error('Unsupported SQL: ' + sql);
    }
  }; } }; }
}
function googleMock(db, options = {}) {
  const state = { files: new Map(), sessions: new Map(), grants: [], events: [], requests: [], messages: [], sends: 0, generated: 0, uploads: 0, receiptSnapshotsAtSend: [], options };
  state.files.set(ROOT, { id: ROOT, mimeType: 'application/vnd.google-apps.folder', capabilities: { canAddChildren: true } });
  async function parseUpload(body) {
    const bytes = Buffer.from(await body.arrayBuffer()), first = bytes.indexOf('\r\n\r\n') + 4, end = bytes.indexOf('\r\n--', first), start = bytes.indexOf('\r\n\r\n', end) + 4, finish = bytes.lastIndexOf('\r\n--');
    const metadata = JSON.parse(bytes.subarray(first, end).toString('utf8')), blob = new Blob([bytes.subarray(start, finish)], { type: metadata.mimeType });
    return { metadata: { ...metadata, size: String(blob.size), blob }, blob };
  }
  state.fetch = async (urlString, init = {}) => {
    const url = new URL(urlString), method = init.method || 'GET';
    assert.equal(init.headers.Authorization, 'Bearer access-private');
    assert.equal(init.redirect, 'manual'); state.requests.push(urlString);
    if (url.pathname.endsWith('/files/generateIds')) {
      if (options.archiveRedirect) return new Response('', { status: options.archiveRedirect, headers: { Location: 'https://untrusted.example/steal-token' } });
      if (options.pauseIds) await options.pauseIds();
      const ids = Array.from({ length: Number(url.searchParams.get('count')) }, () => 'generated_' + String(++state.generated).padStart(5, '0'));
      state.events.push('generate-ids'); return Response.json({ ids });
    }
    if (options.requireSharedDrive && /^\/(?:upload\/)?drive\/v3\/files(?:\/|$)/.test(url.pathname) && method !== 'PUT' && url.searchParams.get('supportsAllDrives') !== 'true') return Response.json({error:{errors:[{reason:'notFound'}]}},{status:404});
    const fileMatch = url.pathname.match(/\/drive\/v3\/files\/([^/]+)$/);
    if (method === 'GET' && fileMatch && options.driveErrorFor) { const failure = options.driveErrorFor(decodeURIComponent(fileMatch[1])); if (failure) return Response.json(failure.body, { status: failure.status }); }
    if (method === 'GET' && fileMatch && options.omitMaskedMetadata && url.searchParams.has('fields')) return Response.json({id:decodeURIComponent(fileMatch[1])});
    if (method === 'GET' && fileMatch) { const file = state.files.get(decodeURIComponent(fileMatch[1])); return file ? (url.searchParams.get('alt') === 'media' ? new Response(file.blob, { headers: { 'Content-Type': file.mimeType } }) : Response.json(file)) : Response.json({ error: 'not_found' }, { status: 404 }); }
    if (method === 'GET' && url.pathname === '/drive/v3/files') { const q = url.searchParams.get('q') || '', parent = q.match(/^'([^']+)' in parents/)?.[1]; return Response.json({ files: [...state.files.values()].filter(file => file.parents?.includes(parent) && (!q.includes("mimeType = 'application/vnd.google-apps.folder'") || file.mimeType === 'application/vnd.google-apps.folder')).map(({ id, name, appProperties, mimeType, size }) => ({ id, name, appProperties, mimeType, size })) }); }
    if (method === 'GET' && /^\/gmail\/v1\/users\/me\/messages\//.test(url.pathname)) { if (options.legacyMetadataFailure) return Response.json({}, { status: 403 }); return Response.json({ payload: { headers: options.legacyHeaders || [] } }); }
    if (url.pathname.endsWith('/permissions')) {
      if (method === 'GET') return Response.json({ permissions: state.grants });
      const grant = JSON.parse(init.body);
      assert.equal(url.searchParams.get('sendNotificationEmail'), 'false');
      assert.deepEqual(Object.keys(grant).sort(), ['emailAddress', 'role', 'type']);
      if (options.rejectGrant) return Response.json({}, { status: 403 });
      state.grants.push(grant); state.events.push('grant');
      if (options.failGrantOnce) { options.failGrantOnce = false; throw new Error('Network ended after granting reader access'); }
      return Response.json({ id: 'permission-' + state.grants.length });
    }
    if (url.pathname === '/drive/v3/files' && method === 'POST') {
      const file = JSON.parse(init.body); assert(!state.files.has(file.id), 'Drive create must not duplicate a persisted ID');
      state.files.set(file.id, file); state.events.push('folder'); return Response.json({ id: file.id });
    }
    if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      let metadata;
      if (url.searchParams.get('uploadType') === 'resumable') {
        metadata = JSON.parse(init.body); const location = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=' + metadata.id;
        state.sessions.set(location, metadata); return new Response('', { status: 200, headers: { Location: location } });
      }
      metadata = (await parseUpload(init.body)).metadata;
      if (options.failPendingReceipt && metadata.mimeType === 'application/json') return Response.json({}, { status: 503 });
      state.files.set(metadata.id, metadata); state.uploads++; state.events.push('upload');
      if (options.failUploadOnce) { options.failUploadOnce = false; throw new Error('Network ended after Drive accepted upload'); }
      return Response.json({ id: metadata.id });
    }
    if (method === 'PATCH' && /^\/upload\/drive\/v3\/files\//.test(url.pathname)) {
      if (options.failFinalReceipt && state.sends) return Response.json({}, { status: 503 });
      const id = url.pathname.split('/').pop(), existing = state.files.get(id); assert(existing); const replacement = (await parseUpload(init.body)).metadata;
      state.files.set(id, { ...existing, ...replacement, id }); state.events.push('receipt-update'); return Response.json({ id });
    }
    if (url.pathname === '/upload/drive/v3/files' && method === 'PUT') {
      const metadata = state.sessions.get(urlString); assert(metadata, 'Resumable session must be Google supplied'); metadata.size = String(init.body.size);
      metadata.blob = init.body; state.files.set(metadata.id, metadata); state.uploads++; state.events.push('upload'); return Response.json({ id: metadata.id });
    }
    if (url.pathname === '/upload/gmail/v1/users/me/messages/send') {
      state.sends++; state.events.push('send');
      assert([...db.jobs.values()].some(job => job.status === 'send_pending'), 'A durable claim must precede sending');
      assert.equal(url.searchParams.get('uploadType'), 'media'); assert.equal(init.headers['Content-Type'], 'message/rfc822'); assert(init.body instanceof Blob); assert.equal(Number(init.headers['Content-Length']), init.body.size);
      state.messages.push(await init.body.text());
      const receipt = [...state.files.values()].find(file => file.mimeType === 'application/json');
      state.receiptSnapshotsAtSend.push(receipt ? JSON.parse(await receipt.blob.text()) : null);
      if (options.beforeSendResponse) await options.beforeSendResponse();
      if (options.sendNetworkFailure) throw new Error('Unknown send outcome');
      if (options.sendStatus) return Response.json({}, { status: options.sendStatus, headers: options.sendStatus >= 300 && options.sendStatus < 400 ? { Location: 'https://untrusted.example/steal-token' } : {} });
      if (options.badSendJson) return new Response('not-json', { status: 200 });
      return Response.json({ id: 'gmail-message-' + state.sends });
    }
    throw new Error('Unexpected Google URL: ' + method + ' ' + urlString);
  };
  return state;
}
async function fixture({ materials = [], recipients = { to: [], cc: ['delegate@example.edu.tw'], bcc: [] } } = {}) {
  const { dispatchInternals: util } = await moduleReady;
  const files = [], documents = [], items = [];
  for (const label of LABELS) {
    const file = new File([new Uint8Array([80, 75, 3, 4, 5, 6, 7, 8])], 'SC-115_學權會議_' + label + '.docx', { type: DOCX });
    files.push(file); documents.push({ name: file.name, path: '六寶/' + file.name, type: file.type, size: file.size, sha256: await util.sha256(await file.arrayBuffer()) });
  }
  for (const spec of materials) {
    const file = new File([spec.bytes || new Uint8Array(spec.size || 9)], spec.name || '會議資料.pdf', { type: spec.type || 'application/pdf' });
    files.push(file); items.push({ name: file.name, originalName: file.name, path: '會議資料/' + file.name, purpose: '討論附件', type: file.type, size: file.size, sha256: await util.sha256(await file.arrayBuffer()) });
  }
  const manifest = { schema: 'meeting-dispatch-request', version: 1, status: 'prepared', meetingName: '學權會議', reference: 'SC-1150001', requestedAccount: ACCOUNT, recipients, subject: '【會議資料】學權會議', bodyText: '各位與會人員您好：\n檢附六寶與附件。', documents, materials: items };
  manifest.idempotencyKey = await util.sha256(util.stable({ meetingName: manifest.meetingName, reference: manifest.reference, requestedAccount: ACCOUNT, recipients, subject: manifest.subject, bodyText: manifest.bodyText, documents, materials: items }));
  const pdfs = [];
  function request() { const form = new FormData(); form.append('manifest', JSON.stringify(manifest)); files.forEach(file => form.append('files', file, file.name)); pdfs.forEach(file => form.append('pdfs', file, file.name)); return new Request('https://meeting.example/api/google/dispatch', { method: 'POST', headers: { Origin: 'https://meeting.example' }, body: form }); }
  return { manifest, files, pdfs, request, sizes: new Map([...documents, ...items].map(item => [item.sha256, item.size])) };
}
async function setup(data, options = {}) {
  const { createGoogleDispatcher } = await moduleReady;
  const db = new MemoryDB(), google = googleMock(db, { sizes: data.sizes, ...options }); let owner = 'site-owner';
  let conversions = 0;
  const handler = createGoogleDispatcher({ allowLegacyPdf: options.allowLegacyPdf !== false, checkPdfFonts: options.checkPdfFonts, fetch: google.fetch, requireGoogleConnection: async (_request, _env, authOptions) => { if (options.requireScope) assert.deepEqual(authOptions.requiredScopes, ['https://www.googleapis.com/auth/drive']); return { userId: owner, accessToken: 'access-private', account: options.account || ACCOUNT, historyReady: options.historyReady === true, connection: structuredClone(db.connection) }; }, convertDocxToPdf: async ({ name, token }) => { assert.equal(token, 'access-private'); conversions++; google.events.push('convert'); if (options.failPdf) throw new Error('PDF unavailable'); return { blob: new Blob(['%PDF-1.7\nMock PDF ' + name + (options.nondeterministicPdf ? conversions : '')], { type: 'application/pdf' }), fileName: name.replace(/\.docx$/, '.pdf'), cleanupSucceeded: true }; } });
  return { db, google, handler, env: { DB: db }, setOwner(value) { owner = value; }, getConversions() { return conversions; } };
}

async function addPreparedPdfs(data) {
  const {dispatchInternals:{sha256}}=await moduleReady;
  data.manifest.pdfFontPolicy='DFKai-SB+TimesNewRoman-v1';data.manifest.preparedPdfs=[];
  for(const source of data.manifest.documents){
    const file=new File(['%PDF-1.7\nfont-verified '+source.name],source.name.replace('.docx','.pdf'),{type:'application/pdf'});
    data.pdfs.push(file);data.manifest.preparedPdfs.push({name:file.name,type:file.type,size:file.size,sha256:await sha256(await file.arrayBuffer()),sourceSha256:source.sha256});
  }
}

test('production dispatch refuses missing font-verified PDFs before creating jobs or contacting Drive/Gmail',async()=>{
  const data=await fixture(),state=await setup(data,{allowLegacyPdf:false});
  const response=await state.handler(data.request(),state.env),result=await response.json();
  assert.equal(response.status,400);assert.equal(result.error.code,'PDF_FONT_POLICY');assert.equal(state.db.jobs.size,0);assert.equal(state.google.requests.length,0);
});

test('verified PDF bytes are archived and mailed directly without a second font-substituting conversion',async()=>{
  const data=await fixture({materials:[{name:'原始會議資料 115年（確認版）.pdf'}]});await addPreparedPdfs(data);let checks=0;
  const state=await setup(data,{allowLegacyPdf:false,checkPdfFonts:async blob=>{assert.match(await blob.text(),/font-verified/);checks++;}});
  const response=await state.handler(data.request(),state.env),result=await response.json();
  assert.equal(response.status,200);assert.equal(result.status,'sent');assert.equal(checks,6);assert.equal(state.getConversions(),0);
  for(const file of data.pdfs){const archived=[...state.google.files.values()].find(f=>f.name===file.name);assert.ok(archived);assert.equal(await archived.blob.text(),await file.text());}
  const original=data.files.at(-1),archived=[...state.google.files.values()].find(f=>f.name===original.name);assert.equal(await archived.blob.text(),await original.text());
  const duplicate=await (await state.handler(data.request(),state.env)).json();assert.equal(duplicate.duplicate,true);assert.equal(state.google.sends,1);
});

test('PDF integrity, source association and actual embedded-font policy failures cannot archive or send',async()=>{
  for(const kind of ['checksum','source','fonts']){
    const data=await fixture();await addPreparedPdfs(data);
    if(kind==='checksum')data.manifest.preparedPdfs[0].sha256='0'.repeat(64);
    if(kind==='source')data.manifest.preparedPdfs[0].sourceSha256='0'.repeat(64);
    const state=await setup(data,{allowLegacyPdf:false,checkPdfFonts:async()=>{if(kind==='fonts'){const error=new Error('Font policy failed');error.code='PDF_FONT_POLICY';error.status=400;throw error;}}});
    const response=await state.handler(data.request(),state.env);assert.ok(response.status>=400,kind);assert.equal(state.db.jobs.size,0);assert.equal(state.google.requests.length,0);
  }
});

test('long Unicode attachment names survive archive metadata and both MIME filename encodings',async()=>{
  const name='原始會議資料（含 空格）_'+ '學生議會'.repeat(45)+'.pdf',data=await fixture({materials:[{name}]}),state=await setup(data);
  assert.equal((await state.handler(data.request(),state.env)).status,200);
  assert.ok([...state.google.files.values()].some(f=>f.name===name));
  const header=state.google.messages[0].split('Content-Disposition: attachment;').at(-1).split('Content-Transfer-Encoding:')[0];
  const encodedWords=[...header.split('; filename*')[0].matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map(m=>Buffer.from(m[1],'base64').toString()).join('');assert.equal(encodedWords,name);
  const segments=[...header.matchAll(/filename\*\d+\*=(?:UTF-8'')?([^;\r\n]+)/g)].map(m=>m[1]).join('');assert.equal(decodeURIComponent(segments),name);
});

test('archives six DOCX and selected attachment before a CC-primary Gmail send', async () => {
  const data = await fixture({ materials: [{ name: '議程資料.pdf' }] }), state = await setup(data);
  const response = await state.handler(data.request(), state.env), result = await response.json();
  assert.equal(response.status, 200); assert.equal(result.status, 'sent'); assert.equal(result.deliveryMode, 'attachments');
  assert.equal(state.google.uploads, 15); assert.equal(state.google.files.size, 17); assert.equal(state.google.sends, 1);
  assert.equal(state.google.grants.length, 0, 'Normal email attachments do not require changing private Drive permissions');
  assert(state.google.events.lastIndexOf('upload') < state.google.events.indexOf('send'));
  assert.match(state.google.messages[0], /To: ntut_sc@mail.ntut.edu.tw\r\nCc: delegate@example.edu.tw/);
  assert.equal((state.google.messages[0].match(/Content-Disposition: attachment;/g) || []).length, 7);
  assert(!state.google.messages[0].includes('Content-Type: ' + DOCX), 'The six mail documents are PDF while original Word files remain archived');
  assert.equal([...state.google.files.values()].filter(file => file.mimeType === DOCX).length, 6); assert.equal([...state.google.files.values()].filter(file => file.mimeType === 'application/pdf').length, 7);
  assert.match(state.google.messages[0], /filename\*(?:0\*)?=UTF-8''/); assert.match(state.google.messages[0], /Subject: =\?UTF-8\?B\?/);
  assert.equal(result.safeToRetry, false); assert.equal([...state.db.jobs.values()][0].lock_until, 0);
});

test('a completed fingerprint returns the original result and never resends', async () => {
  const data = await fixture(), state = await setup(data);
  await state.handler(data.request(), state.env);
  const result = await (await state.handler(data.request(), state.env)).json();
  assert.equal(result.duplicate, true); assert.equal(result.messageId, 'gmail-message-1'); assert.equal(state.google.sends, 1); assert.equal(state.google.uploads, 14);
});

test('concurrent submissions acquire a single durable dispatch lease', async () => {
  const data = await fixture(); let release, started; const gate = new Promise(resolve => { release = resolve; }), signal = new Promise(resolve => { started = resolve; });
  const state = await setup(data, { pauseIds: async () => { started(); await gate; } });
  const first = state.handler(data.request(), state.env); await signal;
  const duplicate = await state.handler(data.request(), state.env); assert.equal(duplicate.status, 202); assert.equal((await duplicate.json()).status, 'archiving');
  release(); assert.equal((await first).status, 200); assert.equal(state.google.sends, 1);
});

test('status is scoped to its authenticated owner and excludes recipient addresses', async () => {
  const data = await fixture(), state = await setup(data); await state.handler(data.request(), state.env);
  const url = 'https://meeting.example/api/google/dispatch/status?key=' + data.manifest.idempotencyKey;
  const own = await (await state.handler(new Request(url), state.env)).json(); assert.equal(own.status, 'sent'); assert(!JSON.stringify(own).includes('delegate@example'));
  state.setOwner('different-owner'); const other = await state.handler(new Request(url), state.env); assert.equal(other.status, 404); assert.equal((await other.json()).status, 'not_found');
});

test('invalid file contents, ordering and recipient header injection fail before any Google writes', async t => {
  for (const mutation of ['contents', 'order', 'recipient', 'subject', 'account', 'missing']) await t.test(mutation, async () => {
    const data = await fixture(), state = await setup(data);
    if (mutation === 'contents') data.files[0] = new File(['badbytes'], data.files[0].name, { type: DOCX });
    if (mutation === 'order') [data.files[0], data.files[1]] = [data.files[1], data.files[0]];
    if (mutation === 'recipient') data.manifest.recipients.cc = ['good@example.com\r\nBcc: other@example.com'];
    if (mutation === 'subject') data.manifest.subject = 'test\r\nBcc: other@example.com';
    if (mutation === 'account') data.manifest.requestedAccount = 'personal@gmail.com';
    if (mutation === 'missing') data.files.pop();
    const response = await state.handler(data.request(), state.env); assert(response.status >= 400); assert.equal(state.google.events.length, 0); assert.equal(state.db.jobs.size, 0);
  });
});

test('wrong connected Google account and cross-site request are rejected', async () => {
  const data = await fixture(), state = await setup(data, { account: 'personal@gmail.com' });
  assert.equal((await state.handler(data.request(), state.env)).status, 403);
  const state2 = await setup(data), request = data.request(); request.headers.set('Origin', 'https://attacker.example');
  assert.equal((await state2.handler(request, state2.env)).status, 403); assert.equal(state2.google.sends, 0);
});

test('malformed multipart data is rejected as a client error without Google access', async () => {
  const data = await fixture(), state = await setup(data);
  const request = new Request('https://meeting.example/api/google/dispatch', { method: 'POST', headers: { Origin: 'https://meeting.example', 'Content-Type': 'multipart/form-data; boundary=broken' }, body: 'incomplete' });
  const response = await state.handler(request, state.env); assert.equal(response.status, 400); assert.equal((await response.json()).error.code, 'INVALID_REQUEST'); assert.equal(state.google.events.length, 0);
});

test('an accepted Drive upload with a lost response resumes its pre-generated ID', async () => {
  const data = await fixture(), state = await setup(data, { failUploadOnce: true });
  const failed = await (await state.handler(data.request(), state.env)).json(); assert.equal(failed.status, 'failed'); assert.equal(failed.safeToRetry, true); assert.equal(state.google.sends, 0);
  const ids = [...state.google.files.keys()];
  const recovered = await (await state.handler(data.request(), state.env)).json(); assert.equal(recovered.status, 'sent'); assert.equal(state.google.generated, 15); assert.equal(state.google.files.size, 16); assert.equal(state.google.uploads, 14); assert(ids.every(id => state.google.files.has(id)));
});

test('unknown Gmail outcomes are never automatically resent', async t => {
  for (const option of [{ sendNetworkFailure: true }, { sendStatus: 503 }, { sendStatus: 408 }, { sendStatus: 499 }, { badSendJson: true }]) await t.test(JSON.stringify(option), async () => {
    const data = await fixture(), state = await setup(data, option);
    const first = await state.handler(data.request(), state.env), failure = await first.json(); assert.equal(failure.status, 'send_uncertain'); assert.equal(failure.safeToRetry, false);
    const next = await state.handler(data.request(), state.env); assert.equal(next.status, 409); assert.equal((await next.json()).status, 'send_uncertain'); assert.equal(state.google.sends, 1);
  });
});

test('definite Gmail rejection may be explicitly retried without duplicating Drive files', async () => {
  const data = await fixture(), state = await setup(data, { sendStatus: 400 });
  const rejected = await (await state.handler(data.request(), state.env)).json(); assert.equal(rejected.status, 'failed'); assert.equal(rejected.safeToRetry, true);
  delete state.google.options.sendStatus;
  const retried = await (await state.handler(data.request(), state.env)).json(); assert.equal(retried.status, 'sent'); assert.equal(state.google.sends, 2); assert.equal(state.google.uploads, 14);
});

test('an explicit Google 401 marks the stored connection for reauthorization', async () => {
  const data = await fixture(), state = await setup(data, { sendStatus: 401 });
  const result = await (await state.handler(data.request(), state.env)).json(); assert.equal(result.status, 'failed'); assert.equal(result.error.code, 'GOOGLE_REAUTHORIZE'); assert.equal(state.db.reauthorized, true); assert.equal(state.db.connection.status, 'reauthorize'); assert.equal(state.google.sends, 1);
});

test('a stale Gmail 401 cannot invalidate a newer grant saved while the send was in flight', async () => {
  const data = await fixture(); let release, entered;
  const pending = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { entered = resolve; });
  const state = await setup(data, { sendStatus: 401, beforeSendResponse: async () => { entered(); await pending; } });
  const dispatch = state.handler(data.request(), state.env); await started;
  state.db.connection = { ...state.db.connection, status: 'connected', access_token_ciphertext: 'new-consent-access-ciphertext', updated_at: Date.now() };
  release(); const result = await (await dispatch).json();
  assert.equal(result.status, 'failed'); assert.equal(result.error.code, 'GOOGLE_REAUTHORIZE'); assert.equal(state.db.reauthorized, false); assert.equal(state.db.connection.status, 'connected'); assert.equal(state.db.connection.access_token_ciphertext, 'new-consent-access-ciphertext'); assert.equal(state.google.sends, 1, 'The old request is not automatically sent again with a newer token');
});

test('a newer grant does not permit resending an earlier mail with an uncertain outcome', async () => {
  const data = await fixture(); let release, entered;
  const pending = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { entered = resolve; });
  const state = await setup(data, { sendNetworkFailure: true, beforeSendResponse: async () => { entered(); await pending; } });
  const dispatch = state.handler(data.request(), state.env); await started;
  state.db.connection = { ...state.db.connection, access_token_ciphertext: 'new-refresh-access-ciphertext' }; release();
  const result = await (await dispatch).json(); assert.equal(result.status, 'send_uncertain'); assert.equal(result.safeToRetry, false);
  assert.equal((await state.handler(data.request(), state.env)).status, 409); assert.equal(state.google.sends, 1); assert.equal(state.db.connection.status, 'connected'); assert.equal(state.db.reauthorized, false);
});

test('archive redirects stop before uploads and never forward authorization to Location', async t => {
  for (const status of [301, 302, 303, 307, 308]) await t.test(String(status), async () => {
    const data = await fixture(), state = await setup(data, { archiveRedirect: status });
    const response = await state.handler(data.request(), state.env), result = await response.json();
    assert.equal(response.status, 502); assert.equal(result.error.code, 'GOOGLE_REDIRECT'); assert.equal(result.status, 'failed'); assert.equal(result.safeToRetry, true);
    assert.equal(state.google.files.size, 1); assert.equal(state.google.sends, 0); assert.equal(state.google.requests.length, 3); assert(!state.google.requests.some(url => url.includes('untrusted.example')));
  });
});

test('Gmail redirects preserve send uncertainty and cannot trigger a second send', async t => {
  for (const status of [301, 302, 303, 307, 308]) await t.test(String(status), async () => {
    const data = await fixture(), state = await setup(data, { sendStatus: status });
    const response = await state.handler(data.request(), state.env), result = await response.json();
    assert.equal(result.error.code, 'GOOGLE_REDIRECT'); assert.equal(result.status, 'send_uncertain'); assert.equal(result.safeToRetry, false); assert.equal(state.google.uploads, 14);
    assert.equal((await state.handler(data.request(), state.env)).status, 409); assert.equal(state.google.sends, 1); assert(!state.google.requests.some(url => url.includes('untrusted.example')));
  });
});

test('large files use resumable upload and grant named reader access before sending a Drive link', async () => {
  const data = await fixture({ materials: [{ name: '資料甲.pdf', size: 7 * 1024 * 1024 }, { name: '資料乙.pdf', size: 7 * 1024 * 1024 }] }), state = await setup(data);
  const result = await (await state.handler(data.request(), state.env)).json(); assert.equal(result.status, 'sent'); assert.equal(result.deliveryMode, 'drive_link');
  assert.equal(state.google.sessions.size, 2); assert.equal(state.google.uploads, 16); assert.deepEqual(state.google.grants, [{ type: 'user', role: 'reader', emailAddress: 'delegate@example.edu.tw' }]);
  assert(state.google.events.indexOf('grant') < state.google.events.indexOf('send'));
  assert(!state.google.messages[0].includes('Content-Disposition: attachment;'));
  const encodedBody = state.google.messages[0].split('Content-Transfer-Encoding: base64\r\n\r\n')[1].split('\r\n--')[0];
  assert.match(Buffer.from(encodedBody.replace(/\r\n/g, ''), 'base64').toString('utf8'), /https:\/\/drive.google.com\/drive\/folders\/generated_/);
});

test('a failed reader grant prevents any Gmail send', async () => {
  const data = await fixture({ materials: [{ name: '資料甲.pdf', size: 7 * 1024 * 1024 }, { name: '資料乙.pdf', size: 7 * 1024 * 1024 }] }), state = await setup(data, { rejectGrant: true });
  const result = await (await state.handler(data.request(), state.env)).json(); assert.equal(result.status, 'failed'); assert.equal(result.safeToRetry, true); assert.equal(state.google.sends, 0); assert.equal(state.google.uploads, 16);
});

test('a lost reader-grant response resumes without creating duplicate permission entries', async () => {
  const data = await fixture({ materials: [{ name: '資料甲.pdf', size: 7 * 1024 * 1024 }, { name: '資料乙.pdf', size: 7 * 1024 * 1024 }] }), state = await setup(data, { failGrantOnce: true });
  const failed = await (await state.handler(data.request(), state.env)).json(); assert.equal(failed.status, 'failed'); assert.equal(state.google.grants.length, 1); assert.equal(state.google.sends, 0);
  const resumed = await (await state.handler(data.request(), state.env)).json(); assert.equal(resumed.status, 'sent'); assert.equal(state.google.grants.length, 1); assert.equal(state.google.sends, 1); assert.equal(state.google.uploads, 16);
});

test('changed archived bytes and moved archive folders stop a resumed send', async t => {
  for (const mutation of ['checksum', 'parent']) await t.test(mutation, async () => {
    const data = await fixture(), state = await setup(data, { failUploadOnce: true });
    await state.handler(data.request(), state.env);
    const job = [...state.db.jobs.values()][0];
    if (mutation === 'checksum') [...state.google.files.values()].find(file => file.size).sha256Checksum = 'a'.repeat(64);
    else state.google.files.get(job.folder_id).parents = ['other-shared-folder'];
    const result = await (await state.handler(data.request(), state.env)).json(); assert.equal(result.error.code, 'ARCHIVE_CONFLICT'); assert.equal(state.google.sends, 0);
  });
});

test('oversized attachments with BCC are rejected before Drive writes to preserve recipient privacy', async () => {
  const data = await fixture({ materials: [{ name: '資料甲.pdf', size: 7 * 1024 * 1024 }, { name: '資料乙.pdf', size: 7 * 1024 * 1024 }], recipients: { to: [], cc: ['delegate@example.edu.tw'], bcc: ['private@example.com'] } }), state = await setup(data);
  const response = await state.handler(data.request(), state.env), result = await response.json(); assert.equal(response.status, 400); assert.equal(result.error.code, 'BCC_LINK_PRIVACY'); assert.equal(result.safeToRetry, true); assert.equal(state.google.events.length, 0);
});

test('normal attachments preserve explicitly entered To, Cc and Bcc without moving recipients', async () => {
  const data = await fixture({ recipients: { to: ['to@example.com'], cc: ['cc@example.com'], bcc: ['bcc@example.com'] } }), state = await setup(data);
  assert.equal((await state.handler(data.request(), state.env)).status, 200);
  assert.match(state.google.messages[0], /To: to@example.com\r\nCc: cc@example.com\r\nBcc: bcc@example.com/);
});

test('binary total and per-file limits are enforced by server validation', async () => {
  const { dispatchInternals: util } = await moduleReady, data = await fixture();
  data.manifest.documents[0].size = util.FILE_LIMIT + 1;
  await assert.rejects(util.validateManifest(data.manifest, data.files), error => error.code === 'INVALID_FILES');
  const large = await fixture({ materials: [{ name: '甲.pdf', size: 10 * 1024 * 1024 }, { name: '乙.pdf', size: 10 * 1024 * 1024 }, { name: '丙.pdf', size: 9 * 1024 * 1024 }] });
  await assert.rejects(util.validateManifest(large.manifest, large.files), error => error.code === 'FILES_TOO_LARGE');
});

test('long headers are MIME folded and contain no raw user-provided control fields', async () => {
  const { dispatchInternals: util } = await moduleReady, data = await fixture(), plan = await util.validateManifest(data.manifest, data.files);
  plan.subject = '中文議會會議'.repeat(25); plan.recipients.cc = Array.from({ length: 100 }, (_, index) => 'person' + index + '@example.edu.tw');
  const output = await util.makeMime(plan, data.files), raw = await output.body.text();
  assert(raw.split('\r\n').every(line => line.length <= 998));
  assert.match(raw, /Cc: person0@example.edu.tw,\r\n person1@example.edu.tw/);
});

test('chunked attachment MIME preserves bytes across multiple base64 chunks and an empty file', async () => {
  const { dispatchInternals: util } = await moduleReady;
  const bytes = new Uint8Array(57 * 1024 * 2 + 17); bytes.forEach((_, index) => { bytes[index] = index % 251; });
  const data = await fixture({ materials: [{ name: '長檔.bin', type: 'application/octet-stream', bytes }, { name: '空白.bin', type: 'application/octet-stream', bytes: new Uint8Array(0) }] });
  const plan = await util.validateManifest(data.manifest, data.files), mime = await util.makeMime(plan, data.files), raw = await mime.body.text();
  const sections = raw.split('Content-Disposition: attachment;');
  const encoded = sections[7].split('Content-Transfer-Encoding: base64\r\n\r\n')[1].split('\r\n--')[0];
  assert.deepEqual(new Uint8Array(Buffer.from(encoded.replace(/\r\n/g, ''), 'base64')), bytes);
  assert.equal(mime.size, Buffer.byteLength(raw)); assert(raw.split('\r\n').every(line => line.length <= 998));
  const empty = sections[8].split('Content-Transfer-Encoding: base64\r\n\r\n')[1].split('\r\n--')[0]; assert.equal(empty, '');
});

test('long Unicode filenames use RFC2231 continuations within SMTP line limits', async () => {
  const { dispatchInternals: util } = await moduleReady;
  const name = '會議附件'.repeat(38) + '.pdf', data = await fixture({ materials: [{ name }] }), plan = await util.validateManifest(data.manifest, data.files);
  const output = await util.makeMime(plan, data.files), raw = await output.body.text(); assert(raw.split('\r\n').every(line => line.length <= 998));
  const header = raw.split('Content-Disposition: attachment;').at(-1).split('\r\nContent-Transfer-Encoding')[0];
  const segments = [...header.matchAll(/filename\*\d+\*=(?:UTF-8'')?([^;\r\n]+)/g)].map(match => match[1]);
  assert.equal(decodeURIComponent(segments.join('')), name);
});

test('incoming multipart stream is bounded even without Content-Length', async () => {
  const { dispatchInternals: util } = await moduleReady, data = await fixture(), state = await setup(data);
  const boundary = 'limited-boundary', chunk = new Uint8Array(1024 * 1024); let count = 0;
  const body = new ReadableStream({ pull(controller) { if (!count++) { controller.enqueue(new TextEncoder().encode('--' + boundary + '\r\nContent-Disposition: form-data; name="manifest"\r\n\r\n')); return; } if (count <= util.TOTAL_LIMIT / chunk.length + 4) controller.enqueue(chunk); else controller.close(); } });
  const request = new Request('https://meeting.example/api/google/dispatch', { method: 'POST', headers: { Origin: 'https://meeting.example', 'Content-Type': 'multipart/form-data; boundary=' + boundary }, body, duplex: 'half' });
  const response = await state.handler(request, state.env); assert.equal(response.status, 413); assert.equal((await response.json()).error.code, 'FILES_TOO_LARGE'); assert.equal(state.google.events.length, 0);
});

test('history returns exact persisted CC, twelve document names, receipt and the fixed root', async () => {
  const data = await fixture({ recipients: { to: [], cc: ['first@example.com', 'second@example.com'], bcc: [] }, materials: [{ name: '書面資料.pdf' }] }), state = await setup(data);
  const dispatched = await (await state.handler(data.request(), state.env)).json();
  const response = await state.handler(new Request('https://meeting.example/api/google/history'), state.env), history = await response.json();
  assert.equal(response.status, 200); assert.equal(history.items.length, 1); const item = history.items[0];
  assert.equal(item.meetingName, '學權會議'); assert.equal(item.reference, 'SC-1150001'); assert.deepEqual(item.cc, ['first@example.com', 'second@example.com']); assert.equal(item.documents.length, 12); assert.equal(item.documents.filter(file => file.format === 'PDF').length, 6); assert.equal(item.materials[0].name, '書面資料.pdf'); assert.equal(item.messageId, dispatched.messageId); assert.equal(item.sentAt, dispatched.sentAt); assert.equal(item.receiptStatus, 'complete'); assert.equal(item.legacyMetadataMissing, false);
  const job = [...state.db.jobs.values()][0]; assert.equal(job.root_folder_id, ROOT); assert.deepEqual(state.google.files.get(job.folder_id).parents, [ROOT]);
  state.setOwner('another-owner'); assert.equal((await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json()).items.length, 0);
});

test('legacy history leaves unrecorded names, references, CC and file lists blank', async () => {
  const data = await fixture(), state = await setup(data);
  state.db.jobs.set('site-owner:' + 'b'.repeat(64), { owner_id: 'site-owner', fingerprint: 'b'.repeat(64), status: 'sent', plan_json: '{"deliveryMode":"attachments"}', folder_url: 'https://drive.google.com/drive/folders/old-folder', message_id: 'old-gmail-id', created_at: 1000, updated_at: 2000, sent_at: 2000 });
  const item = (await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json()).items[0];
  assert.equal(item.meetingName, ''); assert.equal(item.reference, ''); assert.deepEqual(item.cc, []); assert.deepEqual(item.documents, []); assert.deepEqual(item.materials, []); assert.equal(item.legacyMetadataMissing, true); assert.match(item.metadataNotice, /留空/); assert.equal(item.sentAt, 2000); assert.equal(item.messageId, 'old-gmail-id');
});

test('pending receipt exists before Gmail and is updated only after the real acknowledgement', async () => {
  const data = await fixture(), state = await setup(data); const result = await (await state.handler(data.request(), state.env)).json();
  const pending = state.google.receiptSnapshotsAtSend[0]; assert(pending); assert.equal(pending.status, 'pending'); assert.equal(pending.sentAt, null); assert.equal(pending.gmailMessageId, ''); assert.equal(pending.documents.length, 12); assert.deepEqual(pending.cc, data.manifest.recipients.cc);
  const job = [...state.db.jobs.values()][0], saved = JSON.parse(job.plan_json), receipt = JSON.parse(await state.google.files.get(saved.receipt.jsonId).blob.text());
  assert.equal(receipt.status, 'sent'); assert.equal(receipt.sentAt, result.sentAt); assert.equal(receipt.gmailMessageId, 'gmail-message-1'); assert.equal(result.receiptStatus, 'complete');
  assert(state.google.events.indexOf('receipt-update') > state.google.events.indexOf('send'));
});

test('receipt HTML escapes user-provided meeting and attachment text', async () => {
  const data = await fixture(), state = await setup(data); data.manifest.meetingName = '<img src=x onerror=alert(1)>';
  const { dispatchInternals: util } = await moduleReady;
  data.manifest.idempotencyKey = await util.sha256(util.stable({ meetingName: data.manifest.meetingName, reference: data.manifest.reference, requestedAccount: ACCOUNT, recipients: data.manifest.recipients, subject: data.manifest.subject, bodyText: data.manifest.bodyText, documents: data.manifest.documents, materials: data.manifest.materials }));
  assert.equal((await state.handler(data.request(), state.env)).status, 200);
  const saved = JSON.parse([...state.db.jobs.values()][0].plan_json), html = await state.google.files.get(saved.receipt.htmlId).blob.text(); assert(!html.includes('<img')); assert(html.includes('&lt;img'));
});

test('failure to archive the pending receipt blocks Gmail', async () => {
  const data = await fixture(), state = await setup(data, { failPendingReceipt: true });
  const result = await (await state.handler(data.request(), state.env)).json(); assert.equal(result.status, 'failed'); assert.equal(result.safeToRetry, true); assert.equal(state.google.sends, 0);
});

test('post-send receipt failures never resend Gmail and a dedicated retry repairs only the receipt', async () => {
  const data = await fixture(), state = await setup(data, { failFinalReceipt: true });
  const result = await (await state.handler(data.request(), state.env)).json(); assert.equal(result.status, 'sent'); assert.equal(result.receiptStatus, 'issue'); assert.equal(result.safeToRetry, false); assert.equal(state.google.sends, 1);
  const duplicate = await (await state.handler(data.request(), state.env)).json(); assert.equal(duplicate.status, 'sent'); assert.equal(duplicate.duplicate, true); assert.equal(state.google.sends, 1);
  delete state.google.options.failFinalReceipt;
  const response = await state.handler(new Request('https://meeting.example/api/google/dispatch/receipt?key=' + data.manifest.idempotencyKey, { method: 'POST', headers: { Origin: 'https://meeting.example' } }), state.env), repaired = await response.json();
  assert.equal(response.status, 200); assert.equal(repaired.status, 'sent'); assert.equal(repaired.receiptStatus, 'complete'); assert.equal(state.google.sends, 1); assert.equal(state.getConversions(), 6);
});

test('receipt retry is owner-only and cannot send mail for an uncertain job', async () => {
  const data = await fixture(), state = await setup(data, { sendNetworkFailure: true }); await state.handler(data.request(), state.env);
  const retry = () => new Request('https://meeting.example/api/google/dispatch/receipt?key=' + data.manifest.idempotencyKey, { method: 'POST', headers: { Origin: 'https://meeting.example' } });
  assert.equal((await state.handler(retry(), state.env)).status, 409); state.setOwner('another-owner'); assert.equal((await state.handler(retry(), state.env)).status, 404); assert.equal(state.google.sends, 1);
});

test('a PDF conversion failure blocks sending and preserves the original input fingerprint', async () => {
  const data = await fixture(), state = await setup(data, { failPdf: true });
  const result = await (await state.handler(data.request(), state.env)).json(); assert.equal(result.status, 'failed'); assert.equal(result.fingerprint, data.manifest.idempotencyKey); assert.equal(result.safeToRetry, true); assert.equal(state.google.sends, 0);
});

test('retries reuse already archived PDF bytes instead of nondeterministic reconversion', async () => {
  const data = await fixture(), state = await setup(data, { failPendingReceipt: true, nondeterministicPdf: true });
  await state.handler(data.request(), state.env); assert.equal(state.getConversions(), 6);
  delete state.google.options.failPendingReceipt;
  const result = await (await state.handler(data.request(), state.env)).json(); assert.equal(result.status, 'sent'); assert.equal(state.getConversions(), 6); assert.equal(state.google.sends, 1); assert.equal(result.fingerprint, data.manifest.idempotencyKey);
});

test('another send for the same meeting appends files and reuses its existing fixed-root folder', async () => {
  const data = await fixture(), state = await setup(data); await state.handler(data.request(), state.env); const first = [...state.db.jobs.values()][0], oldIds = [...state.google.files.keys()];
  const { dispatchInternals: util } = await moduleReady;
  data.manifest.subject = '【更新會議資料】學權會議'; data.manifest.idempotencyKey = await util.sha256(util.stable({ meetingName: data.manifest.meetingName, reference: data.manifest.reference, requestedAccount: ACCOUNT, recipients: data.manifest.recipients, subject: data.manifest.subject, bodyText: data.manifest.bodyText, documents: data.manifest.documents, materials: data.manifest.materials }));
  assert.equal((await state.handler(data.request(), state.env)).status, 200); const jobs = [...state.db.jobs.values()]; assert.equal(jobs.length, 2); assert.equal(jobs[1].folder_id, first.folder_id); assert.equal(state.google.events.filter(event => event === 'folder').length, 1); assert(oldIds.every(id => state.google.files.has(id))); assert.equal(state.google.uploads, 28); assert.equal(state.google.sends, 2);
});

test('a pre-existing meeting folder under the fixed root is reused without overwriting its files', async () => {
  const data = await fixture(), state = await setup(data); state.google.files.set('existing_meeting_folder', { id: 'existing_meeting_folder', name: 'SC-1150001_學權會議', mimeType: 'application/vnd.google-apps.folder', parents: [ROOT] });
  state.google.files.set('prior_meeting_file', { id: 'prior_meeting_file', name: '舊資料.pdf', mimeType: 'application/pdf', parents: ['existing_meeting_folder'], blob: new Blob(['old']) });
  const result = await (await state.handler(data.request(), state.env)).json(); assert.equal(result.status, 'sent'); assert.equal([...state.db.jobs.values()][0].folder_id, 'existing_meeting_folder'); assert.equal(state.google.events.filter(event => event === 'folder').length, 0); assert.equal(await state.google.files.get('prior_meeting_file').blob.text(), 'old');
});

function addLegacyRecord(state, key = 'b'.repeat(64), createdAt = 1000) {
  const folder = 'legacy_meeting_folder';
  const fileIds = [...LABELS.map((_, index) => 'legacy_document_' + index), 'legacy_material_file'];
  state.db.jobs.set('site-owner:' + key, { owner_id: 'site-owner', fingerprint: key, status: 'sent', plan_json: '{"deliveryMode":"attachments"}', files_json: JSON.stringify(fileIds.map(id => ({ id, sha256: 'a'.repeat(64), uploaded: true }))), folder_id: folder, folder_url: 'https://drive.google.com/drive/folders/' + folder, message_id: 'legacy-gmail-' + key.slice(0, 5), created_at: createdAt, updated_at: 2000, sent_at: 2000 });
  state.google.files.set(folder, { id: folder, name: 'SC-1150002_第三次_會議', mimeType: 'application/vnd.google-apps.folder', parents: ['legacy-original-root'] });
  LABELS.forEach((label, index) => state.google.files.set('legacy_document_' + index, { id: 'legacy_document_' + index, name: 'SC-1150002_第三次會議_' + label + '.docx', mimeType: DOCX, size: '100', parents: [folder] }));
  state.google.files.set('legacy_material_file', { id: 'legacy_material_file', name: '舊議程資料.pdf', mimeType: 'application/pdf', size: '300', parents: [folder] });
}

test('legacy backfill reads only known sent IDs metadata and known folder filenames with exact CC', async () => {
  const data = await fixture(), state = await setup(data, { historyReady: true, legacyHeaders: [{ name: 'From', value: '學生議會 <' + ACCOUNT + '>' }, { name: 'Cc', value: '"委員, 甲" <first@example.com>, 議員群組: second@example.com (乙委員), =?UTF-8?B?5LiZ5aeU5ZOh?= <third@example.com>;, FIRST@example.com' }, { name: 'To', value: ACCOUNT }, { name: 'Subject', value: '=?UTF-8?B?' + Buffer.from('會議').toString('base64') + '?=\r\n =?UTF-8?B?' + Buffer.from('資料').toString('base64') + '?=' }, { name: 'Date', value: 'Thu, 15 Oct 2026 10:30:00 +0800' }] });
  addLegacyRecord(state);
  const result = await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json(), item = result.items[0];
  assert.deepEqual(item.cc, ['first@example.com', 'second@example.com', 'third@example.com']); assert.equal(item.ccKnown, true); assert.equal(item.meetingName, '第三次_會議'); assert.equal(item.reference, 'SC-1150002'); assert.equal(item.documents.length, 6); assert(item.documents.every(file => file.format === 'Word')); assert.equal(item.materials[0].name, '舊議程資料.pdf'); assert.equal(item.legacyMetadataMissing, false); assert.equal(item.metadataOrigin.cc, 'gmail_metadata'); assert.equal(item.metadataOrigin.files, 'drive_file_ids'); assert.equal(item.sentAt, 2000);
  const gmailRequests = state.google.requests.filter(url => url.includes('gmail.googleapis.com')); assert.equal(gmailRequests.length, 1); const url = new URL(gmailRequests[0]); assert.equal(url.pathname, '/gmail/v1/users/me/messages/legacy-gmail-bbbbb'); assert.equal(url.searchParams.get('format'), 'metadata'); assert.deepEqual(url.searchParams.getAll('metadataHeaders'), ['From', 'To', 'Cc', 'Subject', 'Date']); assert(!url.pathname.includes('/messages?'));
  const saved = JSON.parse([...state.db.jobs.values()][0].plan_json); assert.equal(saved.legacyRecovered, true); assert.equal(saved.subject, '會議資料'); assert.equal(state.google.sends, 0); assert.equal(state.getConversions(), 0);
  const requestsBefore = state.google.requests.length; await state.handler(new Request('https://meeting.example/api/google/history'), state.env); assert.equal(state.google.requests.length, requestsBefore, 'Verified legacy metadata is durable and not repeatedly fetched');
});

test('legacy history without metadata grant leaves CC unknown and never reads Gmail', async () => {
  const data = await fixture(), state = await setup(data); addLegacyRecord(state);
  const item = (await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json()).items[0];
  assert.equal(item.ccKnown, false); assert.deepEqual(item.cc, []); assert.equal(item.legacyMetadataMissing, true); assert.equal(state.google.requests.length, 0);
});

test('legacy metadata failure or a mismatched sender cannot supply CC and does not break history', async t => {
  for (const options of [{ legacyMetadataFailure: true }, { legacyHeaders: [{ name: 'From', value: 'other@gmail.com' }, { name: 'Cc', value: 'should-not-trust@example.com' }] }]) await t.test(JSON.stringify(options), async () => {
    const data = await fixture(), state = await setup(data, { historyReady: true, ...options }); addLegacyRecord(state);
    const response = await state.handler(new Request('https://meeting.example/api/google/history'), state.env), item = (await response.json()).items[0];
    assert.equal(response.status, 200); assert.equal(item.ccKnown, false); assert.deepEqual(item.cc, []); assert.equal(item.legacyMetadataMissing, true); assert.equal(item.meetingName, '第三次_會議'); assert.equal(state.google.sends, 0);
  });
});

test('legacy backfill handles a genuinely absent CC header without inventing recipients', async () => {
  const data = await fixture(), state = await setup(data, { historyReady: true, legacyHeaders: [{ name: 'From', value: ACCOUNT }] }); addLegacyRecord(state);
  const item = (await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json()).items[0]; assert.equal(item.ccKnown, true); assert.deepEqual(item.cc, []); assert.equal(item.legacyMetadataMissing, false);
});

test('legacy backfill processes at most five rows and later refreshes progress to remaining rows', async () => {
  const data = await fixture(), state = await setup(data, { historyReady: true, legacyHeaders: [{ name: 'From', value: ACCOUNT }, { name: 'Cc', value: 'actual@example.com' }] });
  for (let index = 0; index < 7; index++) addLegacyRecord(state, String(index).repeat(64), index + 1000);
  const first = (await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json()).items; assert.equal(first.filter(item => item.ccKnown).length, 4); assert.equal(state.google.requests.filter(url => url.includes('gmail.googleapis.com')).length, 4); assert(state.google.requests.length <= 36);
  const second = (await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json()).items; assert.equal(second.filter(item => item.ccKnown).length, 7); assert.equal(state.google.requests.filter(url => url.includes('gmail.googleapis.com')).length, 7); assert.equal(state.google.sends, 0);
});

test('legacy send lists use its saved file IDs and exclude appended files from another send', async () => {
  const data = await fixture(), state = await setup(data, { historyReady: true, legacyHeaders: [{ name: 'From', value: ACCOUNT }] }); addLegacyRecord(state);
  state.google.files.set('another_send_document', { id: 'another_send_document', name: 'SC-1150002_更新_會議通知.pdf', mimeType: 'application/pdf', size: '500', parents: ['legacy_meeting_folder'] });
  state.google.files.set('another_send_material', { id: 'another_send_material', name: '下次會議附件.pdf', mimeType: 'application/pdf', size: '600', parents: ['legacy_meeting_folder'] });
  const item = (await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json()).items[0];
  assert.equal(item.documents.length, 6); assert.equal(item.materials.length, 1); assert(item.documents.every(file => file.format === 'Word')); assert(![...item.documents, ...item.materials].some(file => file.driveFileId.startsWith('another_send')));
});

test('legacy missing or invalid saved IDs cannot attribute current folder contents to that send', async t => {
  for (const filesJson of [null, '[]', 'not-json', '[{"id":"bad"}]']) await t.test(String(filesJson), async () => {
    const data = await fixture(), state = await setup(data, { historyReady: true, legacyHeaders: [{ name: 'From', value: ACCOUNT }] }); addLegacyRecord(state);
    [...state.db.jobs.values()][0].files_json = filesJson;
    const item = (await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json()).items[0];
    assert.deepEqual(item.documents, []); assert.deepEqual(item.materials, []); assert.equal(item.ccKnown, true); assert.equal(item.meetingName, '第三次_會議'); assert.equal(item.legacyMetadataMissing, true); assert.match(item.metadataNotice, /未保存可核對的當次檔案識別碼/);
  });
});

test('unverified cached legacy folder lists are replaced by saved-ID filtering on the next history read', async () => {
  const data = await fixture(), state = await setup(data, { historyReady: true, legacyHeaders: [{ name: 'From', value: ACCOUNT }] }); addLegacyRecord(state);
  const job = [...state.db.jobs.values()][0]; job.plan_json = JSON.stringify({ version: 3, legacyRecovered: true, legacyMetadataMissing: false, legacyRecoveryAttemptedAt: Date.now(), cc: [], ccKnown: true, documents: [{ name: 'unverified-folder-file.pdf' }], materials: [], metadataOrigin: { files: 'drive_folder' } });
  const item = (await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json()).items[0]; assert.equal(item.documents.length, 6); assert(!item.documents.some(file => file.name === 'unverified-folder-file.pdf'));
});

test('a meeting-name-only folder is reused even when the new request has a reference number', async () => {
  const data = await fixture(), state = await setup(data); state.google.files.set('existing_name_only_folder', { id: 'existing_name_only_folder', name: '學權會議', mimeType: 'application/vnd.google-apps.folder', parents: [ROOT] });
  const result = await (await state.handler(data.request(), state.env)).json(); assert.equal(result.status, 'sent'); assert.equal([...state.db.jobs.values()][0].folder_id, 'existing_name_only_folder'); assert.equal(state.google.events.filter(event => event === 'folder').length, 0);
  const query = state.google.requests.map(url => new URL(url)).find(url => url.pathname === '/drive/v3/files' && url.searchParams.has('q')); assert.match(query.searchParams.get('q'), /name = '學權會議'/);
});


test('legacy files are recovered by their own saved IDs even when the original folder is unavailable', async () => {
  const data = await fixture(), state = await setup(data, { historyReady: true, legacyHeaders: [{ name: 'From', value: ACCOUNT }] });
  addLegacyRecord(state); state.google.files.delete('legacy_meeting_folder');
  state.google.files.set('another_meeting_file', { id: 'another_meeting_file', name: '別次附件.pdf', mimeType: 'application/pdf', size: '99' });
  const item = (await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json()).items[0];
  assert.equal(item.documents.length, 6); assert.equal(item.materials.length, 1); assert.equal(item.fileListState, 'ready');
  assert.equal(item.meetingName, ''); assert.equal(item.ccKnown, true); assert.equal(state.google.sends, 0); assert.equal(state.google.uploads, 0);
  assert(!state.google.requests.some(url => new URL(url).searchParams.has('q')), 'History must not scan folder contents or mix another send');
  assert.equal(JSON.parse([...state.db.jobs.values()][0].plan_json).legacyRecoveryIssues[0].source, 'folder');
});

test('an unreadable legacy file leaves a partial exact-ID list and an accurate notice', async () => {
  const data = await fixture(), state = await setup(data, { historyReady: true, legacyHeaders: [{ name: 'From', value: ACCOUNT }] });
  addLegacyRecord(state); state.google.files.delete('legacy_document_2');
  const item = (await (await state.handler(new Request('https://meeting.example/api/google/history'), state.env)).json()).items[0];
  assert.equal(item.documents.length, 5); assert.equal(item.materials.length, 1); assert.equal(item.fileListState, 'partial'); assert.equal(item.ccKnown, true);
  assert.match(item.fileListNotice, /無法讀取/); assert.doesNotMatch(item.fileListNotice, /未保存/); assert.equal(state.google.sends, 0);
});

test('Google Drive service failures retain saved IDs and only safe diagnostics, and explicit refresh retries immediately', async () => {
  const failure = { status: 403, body: { error: { status: 'PERMISSION_DENIED', message: 'private-provider-message-must-not-be-saved', errors: [{ reason: 'accessNotConfigured' }], details: [{ reason: 'SERVICE_DISABLED', metadata: { private: 'secret-value' } }] } } };
  const data = await fixture(), state = await setup(data, { historyReady: true, legacyHeaders: [{ name: 'From', value: ACCOUNT }], driveErrorFor: () => failure }); addLegacyRecord(state);
  const read = query => state.handler(new Request('https://meeting.example/api/google/history' + query), state.env);
  const item = (await (await read('')).json()).items[0]; assert.equal(item.fileListState, 'pending'); assert.match(item.fileListNotice, /啟用 Google Drive API/); assert.equal(item.ccKnown, true);
  const saved = [...state.db.jobs.values()][0]; assert.match(saved.plan_json, /SERVICE_DISABLED/); assert.doesNotMatch(saved.plan_json, /private-provider|secret-value/); assert.equal(saved.status, 'sent'); assert.equal(JSON.parse(saved.files_json).length, 7);
  const count = state.google.requests.length; state.google.options.driveErrorFor = undefined;
  await read(''); assert.equal(state.google.requests.length, count, 'Automatic reads should observe the short failure backoff');
  const retry = (await (await read('?refresh=1')).json()).items[0]; assert.equal(retry.documents.length, 6); assert.equal(retry.materials.length, 1); assert.equal(retry.fileListState, 'ready'); assert.equal(retry.fileListNotice, ''); assert.equal(retry.legacyMetadataMissing, false);
  assert.equal(state.google.sends, 0); assert.equal(state.google.uploads, 0); assert.equal(state.getConversions(), 0);
});

test('large legacy manifests resume exact-ID metadata reads within a per-request Google call budget', async () => {
  const data = await fixture(), state = await setup(data, { historyReady: true, legacyHeaders: [{ name: 'From', value: ACCOUNT }] }); addLegacyRecord(state);
  const job = [...state.db.jobs.values()][0], saved = JSON.parse(job.files_json);
  for (let i=0;i<53;i++) { const id='older_attachment_'+i; saved.push({id,sha256:'b'.repeat(64),uploaded:true});state.google.files.set(id,{id,name:'資料'+i+'.pdf',mimeType:'application/pdf',size:'20'}); }
  job.files_json=JSON.stringify(saved);
  const first=(await (await state.handler(new Request('https://meeting.example/api/google/history'),state.env)).json()).items[0];
  assert(state.google.requests.length<=36);assert.equal(first.fileListState,'partial');assert.equal(first.documents.length+first.materials.length,34);assert.match(first.fileListNotice,/接續讀取/);
  const count=state.google.requests.length,second=(await (await state.handler(new Request('https://meeting.example/api/google/history'),state.env)).json()).items[0];
  assert(state.google.requests.length-count<=36);assert.equal(second.documents.length+second.materials.length,60);assert.equal(second.fileListState,'ready');assert.equal(second.legacyMetadataMissing,false);
  assert.equal(state.google.sends,0);assert.equal(state.google.uploads,0);
});

test('a failed new archive is not described as an old version with unsaved filenames',async()=>{
  const data=await fixture(),state=await setup(data,{driveErrorFor:()=>({status:403,body:{error:{details:[{reason:'SERVICE_DISABLED'}]}}})});
  const failed=await (await state.handler(data.request(),state.env)).json();assert.equal(failed.status,'failed');assert.match(failed.message,/啟用 Google Drive API/);
  const item=(await (await state.handler(new Request('https://meeting.example/api/google/history'),state.env)).json()).items[0];assert.equal(item.fileListState,'not_archived');assert.match(item.fileListNotice,/尚未完成歸檔/);assert.equal(state.google.sends,0);
});


test('shared Drive folders and files are supported in both archive and legacy metadata reads',async()=>{
  const data=await fixture(),state=await setup(data,{requireSharedDrive:true});const sent=await (await state.handler(data.request(),state.env)).json();assert.equal(sent.status,'sent');assert.equal(state.google.sends,1);
  const legacy=await setup(data,{requireSharedDrive:true,historyReady:true,legacyHeaders:[{name:'From',value:ACCOUNT}]});addLegacyRecord(legacy);
  const item=(await (await legacy.handler(new Request('https://meeting.example/api/google/history'),legacy.env)).json()).items[0];assert.equal(item.documents.length,6);assert.equal(item.materials.length,1);assert.equal(item.legacyMetadataMissing,false);assert.equal(legacy.google.sends,0);
});


test('incomplete partial metadata is retried for the same saved ID using standard Drive metadata',async()=>{
  const data=await fixture(),state=await setup(data,{historyReady:true,omitMaskedMetadata:true,legacyHeaders:[{name:'From',value:ACCOUNT}]});addLegacyRecord(state);
  const item=(await (await state.handler(new Request('https://meeting.example/api/google/history'),state.env)).json()).items[0];assert.equal(item.documents.length,6);assert.equal(item.materials.length,1);assert.equal(item.fileListState,'ready');assert.equal(item.legacyMetadataMissing,false);
  const drive=state.google.requests.map(url=>new URL(url)).filter(url=>url.pathname.startsWith('/drive/v3/files/'));assert.equal(drive.filter(url=>url.searchParams.has('fields')).length,1);assert.equal(drive[0].pathname,drive[1].pathname);assert(drive.slice(1).every(url=>!url.searchParams.has('fields')));assert.equal(state.google.sends,0);
});


test('trash status preserves historical filenames without restoring or resending files',async()=>{
  const data=await fixture(),state=await setup(data,{historyReady:true,legacyHeaders:[{name:'From',value:ACCOUNT}]});addLegacyRecord(state);
  for(const file of state.google.files.values())if(file.id!==ROOT)file.trashed=true;
  const item=(await (await state.handler(new Request('https://meeting.example/api/google/history'),state.env)).json()).items[0];
  assert.equal(item.documents.length,6);assert.equal(item.materials.length,1);assert.equal(item.fileListState,'ready');assert.equal(item.folderTrashed,true);assert.match(item.fileListNotice,/垃圾桶/);assert(item.documents.every(file=>file.lookupTrashed));assert.equal(item.meetingName,'第三次_會議');assert.equal(item.legacyMetadataMissing,false);
  assert.equal(state.google.sends,0);assert.equal(state.google.uploads,0);assert(state.google.requests.every(url=>!url.includes('/upload/')));assert(state.google.files.get('legacy_meeting_folder').trashed);
});
