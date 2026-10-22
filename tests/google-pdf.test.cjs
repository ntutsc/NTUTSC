const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
if (!global.crypto) global.crypto = webcrypto;
const load = () => import('../server/google-pdf.mjs');
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const GOOGLE_DOC = 'application/vnd.google-apps.document';
const document = () => new Blob([fs.readFileSync(path.join(__dirname, '../templates/minutes.docx'))], { type: DOCX });
const pdf = () => new Response('%PDF-1.7\nmock transport bytes\n%%EOF', { headers: { 'Content-Type': 'application/pdf' } });
const created = () => Response.json({ id: 'GoogleDoc123456', mimeType: GOOGLE_DOC });

test('converts a genuine retained DOCX using Google Docs import, exports PDF, then reversibly trashes only its temporary Doc', async () => {
  const { createGooglePdfService } = await load(); const calls = [];
  const service = createGooglePdfService({ random: () => 'test-id', fetch: async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.redirect, 'manual'); assert.equal(options.headers.Authorization, 'Bearer server-only-token');
    assert.equal(new URL(url).origin, 'https://www.googleapis.com');
    if (options.method === 'POST') {
      const body = await options.body.text(); assert.match(body, /application\/vnd\.google-apps\.document/);
      assert.match(body, /application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document/);
      assert.match(body, /"parents":\["PrivateFolder123"\]/); assert.doesNotMatch(body, /permissions|anyone|domain/);
      return created();
    }
    if (options.method === 'PATCH') { assert.deepEqual(JSON.parse(options.body), { trashed: true }); return Response.json({ id: 'GoogleDoc123456', trashed: true }); }
    assert.match(url, /GoogleDoc123456\/export\?mimeType=application%2Fpdf$/); return pdf();
  } });
  const result = await service.convertDocxToPdf({ blob: document(), name: '115年學權會議.docx', token: 'server-only-token', parentFolderId: 'PrivateFolder123' });
  assert.equal(result.fileName, '115年學權會議.pdf'); assert.equal(result.blob.type, 'application/pdf');
  assert.equal(result.cleanupSucceeded, true); assert.equal(result.conversionFileId, 'GoogleDoc123456');
  assert.match(await result.blob.text(), /^%PDF-/); assert.equal(calls.length, 3);
  assert.ok(calls.every(call => call.options.method !== 'DELETE'));
});

test('export failure still trashes the temporary Doc; failed cleanup does not discard a successful PDF', async () => {
  const { createGooglePdfService } = await load(); let cleaned = false;
  const rejected = createGooglePdfService({ fetch: async (_, options) => {
    if (options.method === 'POST') return created();
    if (options.method === 'PATCH') { cleaned = true; return Response.json({ trashed: true }); }
    return Response.json({ error: 'server details must not leak' }, { status: 503 });
  } });
  await assert.rejects(rejected.convertDocxToPdf({ blob: document(), token: 'secret' }), error => error.code === 'GOOGLE_PDF_FAILED' && !error.message.includes('server details'));
  assert.equal(cleaned, true);
  const cleanupRejected = createGooglePdfService({ fetch: async (_, options) => options.method === 'POST' ? created() : options.method === 'PATCH' ? new Response(null, { status: 403 }) : pdf() });
  const success = await cleanupRejected.convertDocxToPdf({ blob: document(), token: 'secret' });
  assert.equal(success.cleanupSucceeded, false); assert.equal(success.blob.type, 'application/pdf');
});

test('rejects redirects and invalid PDFs, with no redirection or token propagation to other hosts', async () => {
  const { createGooglePdfService } = await load(); const calls = [];
  const redirect = createGooglePdfService({ fetch: async (url, options) => { calls.push(url); assert.equal(options.redirect, 'manual'); return new Response(null, { status: 302, headers: { Location: 'https://outside.invalid/' } }); } });
  await assert.rejects(redirect.convertDocxToPdf({ blob: document(), token: 'secret' }), error => error.code === 'GOOGLE_PDF_REDIRECT');
  assert.equal(calls.length, 1); assert.ok(!calls[0].includes('outside.invalid'));
  for (const response of [() => new Response('<html>not PDF</html>', { headers: { 'Content-Type': 'text/html' } }), () => new Response('incorrect bytes', { headers: { 'Content-Type': 'application/pdf' } })]) {
    let cleaned = false;
    const service = createGooglePdfService({ fetch: async (_, options) => options.method === 'POST' ? created() : options.method === 'PATCH' ? (cleaned = true, Response.json({ trashed: true })) : response() });
    await assert.rejects(service.convertDocxToPdf({ blob: document(), token: 'secret' }), error => error.code === 'INVALID_GOOGLE_PDF_RESPONSE');
    assert.equal(cleaned, true);
  }
});

test('bounds Word input and PDF output to 10 MiB and refuses invalid parent IDs before any request', async () => {
  const { createGooglePdfService, GOOGLE_PDF_LIMIT } = await load(); let requests = 0;
  const service = createGooglePdfService({ fetch: async () => { requests++; throw new Error('must not be called'); } });
  await assert.rejects(service.convertDocxToPdf({ blob: new Blob([new Uint8Array(GOOGLE_PDF_LIMIT + 1)]), token: 'secret' }), /10 MB/);
  await assert.rejects(service.convertDocxToPdf({ blob: document(), token: 'secret', parentFolderId: '../outside' }), /識別碼/);
  await assert.rejects(service.convertDocxToPdf({ blob: new Blob(['not-a-docx']), token: 'secret' }), /完整的 Word/);
  assert.equal(requests, 0);
  let cleaned = false;
  const tooLarge = createGooglePdfService({ fetch: async (_, options) => options.method === 'POST' ? created() : options.method === 'PATCH' ? (cleaned = true, Response.json({ trashed: true })) : new Response('%PDF-1.7', { headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(GOOGLE_PDF_LIMIT + 1) } }) });
  await assert.rejects(tooLarge.convertDocxToPdf({ blob: document(), token: 'secret' }), error => error.code === 'PDF_TOO_LARGE');
  assert.equal(cleaned, true);
});

function request(fields, headers = {}) {
  const form = new FormData();
  for (const [key, value] of fields || [['file', document()], ['name', '學權會議.docx']]) form.append(key, value);
  return new Request('https://meetings.example.test/api/google/pdf', { method: 'POST', headers: { Origin: 'https://meetings.example.test', ...headers }, body: form });
}
test('same-origin authenticated PDF endpoint requests full Drive scope and returns RFC5987 download filename', async () => {
  const { createGooglePdfHandler } = await load(); let called = false;
  const handle = createGooglePdfHandler({ auth: async (_, __, options) => {
    assert.deepEqual([...options.requiredScopes], ['https://www.googleapis.com/auth/drive']);
    return { userId: 'visitor123', accessToken: 'server-secret' };
  }, convert: async ({ blob, name, token }) => {
    assert.equal(token, 'server-secret'); assert.equal(blob.size, document().size); assert.equal(name, '學權會議.docx'); called = true;
    return { blob: await pdf().blob(), fileName: '學權會議.pdf', cleanupSucceeded: true };
  } });
  const response = await handle(request(), {});
  assert.equal(called, true); assert.equal(response.status, 200); assert.equal(response.headers.get('Content-Type'), 'application/pdf');
  assert.match(response.headers.get('Content-Disposition'), /filename\*=UTF-8''%E5/);
  assert.equal(response.headers.get('Cache-Control'), 'no-store'); assert.ok(!(await response.text()).includes('server-secret'));
});

test('PDF endpoint rejects cross-origin, missing login, client token fields, and duplicate files without converting', async () => {
  const { createGooglePdfHandler } = await load(); let conversions = 0;
  const handle = createGooglePdfHandler({ auth: async () => ({ userId: 'v', accessToken: 'secret' }), convert: async () => { conversions++; throw new Error('not allowed'); } });
  const cross = await handle(request(undefined, { Origin: 'https://outside.invalid' }), {}); assert.equal(cross.status, 403);
  const suppliedToken = await handle(request([['file', document()], ['token', 'browser-token']]), {}); assert.equal(suppliedToken.status, 400);
  const duplicates = await handle(request([['file', document()], ['file', document()]]), {}); assert.equal(duplicates.status, 400);
  const noLogin = createGooglePdfHandler({ auth: async () => null, convert: async () => { conversions++; } });
  assert.equal((await noLogin(request(), {})).status, 401); assert.equal(conversions, 0);
});
