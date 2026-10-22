import { requireGoogleConnection, ensureSameOrigin, errorResponse, AppError } from './google-auth.mjs';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const GOOGLE_DOC = 'application/vnd.google-apps.document';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,mimeType';
export const GOOGLE_PDF_REQUIRED_SCOPES = Object.freeze(['https://www.googleapis.com/auth/drive']);
export const GOOGLE_PDF_LIMIT = 10 * 1024 * 1024;
const REQUEST_LIMIT = GOOGLE_PDF_LIMIT + 64 * 1024;
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{8,200}$/.test(value);
const fail = (code, message, status = 400) => { throw new AppError(code, message, status); };
function safeName(value) {
  return (typeof value === 'string' ? value : '').trim().replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_').replace(/^\.+/, '_').slice(0, 150) || '會議文件.docx';
}
function pdfName(name) { return safeName(name).replace(/\.docx$/i, '') + '.pdf'; }
function contentDisposition(name) {
  const encoded = encodeURIComponent(name).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return 'attachment; filename="meeting.pdf"; filename*=UTF-8\'\'' + encoded;
}
async function limitedBytes(response, limit, message) {
  const length = Number(response.headers.get('Content-Length') || 0);
  if (length > limit) fail('PDF_TOO_LARGE', message, 413);
  if (!response.body) fail('PDF_EMPTY', 'Google 未傳回 PDF 內容。', 502);
  const reader = response.body.getReader(), parts = []; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); fail('PDF_TOO_LARGE', message, 413); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(size); let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.byteLength; }
  return result;
}

export function createGooglePdfService({ fetch: doFetch = (...args) => fetch(...args), random = () => crypto.randomUUID() } = {}) {
  async function api(url, token, options = {}) {
    // Every URL is composed in this module. Redirects must never forward a token.
    const parsed = new URL(url);
    if (parsed.origin !== 'https://www.googleapis.com' || !/^\/(?:upload\/)?drive\/v3\/files(?:\/|\?|$)/.test(parsed.pathname + parsed.search)) fail('INVALID_GOOGLE_ENDPOINT', 'PDF 轉換位址無效。', 500);
    let response;
    try { response = await doFetch(url, { ...options, redirect: 'manual', headers: { ...options.headers, Authorization: 'Bearer ' + token } }); }
    catch (error) { if (error?.name === 'AbortError') throw new AppError('PDF_CANCELLED', 'PDF 轉換已取消或逾時，請稍後重試。', 408); throw new AppError('GOOGLE_PDF_UNAVAILABLE', '無法連接 Google PDF 轉換服務，請稍後重試。', 502); }
    if (response.status >= 300 && response.status < 400) fail('GOOGLE_PDF_REDIRECT', 'Google 傳回非預期的轉址，已停止 PDF 轉換。', 502);
    if (!response.ok) {
      const status = response.status;
      const error = new AppError(status === 401 || status === 403 ? 'GOOGLE_PDF_AUTH' : status === 429 ? 'GOOGLE_PDF_RATE_LIMIT' : 'GOOGLE_PDF_FAILED', status === 401 || status === 403 ? 'Google PDF 轉換權限不足或已失效，請重新授權 Google Drive。' : status === 429 ? 'Google PDF 轉換次數暫時受限，請稍後重試。' : 'Google 無法轉換這份 Word 文件；請確認檔案完整，或改用 Word 列印為 PDF。', status === 401 || status === 403 ? 403 : status === 429 ? 429 : 502);
      error.googleStatus = status; throw error;
    }
    return response;
  }
  async function convertDocxToPdf({ blob, name, token, parentFolderId, signal } = {}) {
    if (!(blob instanceof Blob) || blob.size < 4 || blob.size > GOOGLE_PDF_LIMIT) fail('INVALID_DOCX_SIZE', 'Word 文件需介於 4 bytes 至 10 MB；較大的文件請使用 Word 列印為 PDF。', 413);
    if (typeof token !== 'string' || !token || token.length > 8192 || /[\r\n\s]/.test(token)) fail('GOOGLE_PDF_AUTH', '請先連接 Google 帳號。', 401);
    if (parentFolderId != null && !validId(parentFolderId)) fail('INVALID_PARENT_FOLDER', 'PDF 暫存資料夾識別碼無效。');
    const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    if (![80, 75, 3, 4].every((byte, index) => signature[index] === byte)) fail('INVALID_DOCX', '請提供完整的 Word（.docx）文件。');
    if (signal?.aborted) fail('PDF_CANCELLED', 'PDF 轉換已取消。', 408);
    const cleanName = safeName(name), boundary = 'meeting_pdf_' + random().replace(/[^a-zA-Z0-9]/g, '');
    const metadata = { name: '[會議六寶 PDF 轉換暫存] ' + cleanName.replace(/\.docx$/i, ''), mimeType: GOOGLE_DOC, ...(parentFolderId ? { parents: [parentFolderId] } : {}), appProperties: { meetingPdfTemporary: 'v1' } };
    const body = new Blob(['--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(metadata) + '\r\n--' + boundary + '\r\nContent-Type: ' + DOCX + '\r\n\r\n', blob, '\r\n--' + boundary + '--\r\n']);
    const controller = new AbortController(), abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true }); const timeout = setTimeout(abort, 120000);
    let conversionFileId, result, cleanupSucceeded = false;
    try {
      const createdResponse = await api(UPLOAD, token, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body, signal: controller.signal });
      let created; try { created = await createdResponse.json(); } catch { fail('INVALID_GOOGLE_PDF_RESPONSE', 'Google 未傳回有效的轉換識別碼。', 502); }
      if (!validId(created.id)) fail('INVALID_GOOGLE_PDF_RESPONSE', 'Google 未傳回有效的轉換識別碼。', 502);
      conversionFileId = created.id;
      if (created.mimeType && created.mimeType !== GOOGLE_DOC) fail('INVALID_GOOGLE_PDF_RESPONSE', 'Google 未將 Word 文件轉成可匯出的文件。', 502);
      const exported = await api(DRIVE + '/' + encodeURIComponent(conversionFileId) + '/export?mimeType=application%2Fpdf', token, { signal: controller.signal });
      if ((exported.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase() !== 'application/pdf') fail('INVALID_GOOGLE_PDF_RESPONSE', 'Google 未傳回 PDF 文件，請稍後重試。', 502);
      // Drive files.export itself is limited to 10 MB; keep the same bound locally.
      const bytes = await limitedBytes(exported, GOOGLE_PDF_LIMIT, 'Google PDF 匯出上限為 10 MB；請縮小文件或使用 Word 列印為 PDF。');
      if (bytes.length < 5 || new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') fail('INVALID_GOOGLE_PDF_RESPONSE', 'Google 傳回的 PDF 內容不完整，請稍後重試。', 502);
      result = { blob: new Blob([bytes], { type: 'application/pdf' }), fileName: pdfName(cleanName), conversionFileId };
    } finally {
      clearTimeout(timeout); signal?.removeEventListener('abort', abort);
      if (conversionFileId) {
        const cleanup = new AbortController(), timer = setTimeout(() => cleanup.abort(), 10000);
        try { await api(DRIVE + '/' + encodeURIComponent(conversionFileId) + '?fields=id,trashed', token, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }), signal: cleanup.signal }); cleanupSucceeded = true; }
        catch { /* Reversible cleanup is best effort; never discard a successful PDF. */ }
        finally { clearTimeout(timer); }
      }
    }
    return { ...result, cleanupSucceeded };
  }
  return Object.freeze({ convertDocxToPdf });
}

export const convertDocxToPdf = createGooglePdfService().convertDocxToPdf;

export function createGooglePdfHandler({ fetch: doFetch, auth = requireGoogleConnection, sameOrigin = ensureSameOrigin, convert = null } = {}) {
  const service = convert || createGooglePdfService(doFetch ? { fetch: doFetch } : {}).convertDocxToPdf;
  return async function handleGooglePdf(request, env) {
    try {
      if (new URL(request.url).pathname !== '/api/google/pdf' || request.method !== 'POST') fail('METHOD_NOT_ALLOWED', '請以 POST 要求轉換 PDF。', 405);
      sameOrigin(request);
      const context = await auth(request, env, { requiredScopes: GOOGLE_PDF_REQUIRED_SCOPES });
      if (!context?.userId || !context.accessToken) fail('GOOGLE_PDF_AUTH', '請先登入並連接 Google 帳號。', 401);
      const type = request.headers.get('Content-Type') || '';
      if (!/^multipart\/form-data;\s*boundary=/i.test(type)) fail('INVALID_PDF_REQUEST', '請上傳 Word 文件以轉換 PDF。');
      if (Number(request.headers.get('Content-Length') || 0) > REQUEST_LIMIT) fail('INVALID_DOCX_SIZE', '上傳資料超過 10 MB，請縮小文件。', 413);
      let received = 0;
      const stream = request.body?.pipeThrough(new TransformStream({ transform(chunk, controller) { received += chunk.byteLength; if (received > REQUEST_LIMIT) controller.error(new AppError('INVALID_DOCX_SIZE', '上傳資料超過 10 MB，請縮小文件。', 413)); else controller.enqueue(chunk); } }));
      if (!stream) fail('INVALID_PDF_REQUEST', '缺少 Word 文件。');
      let form;
      try { form = await new Response(stream, { headers: { 'Content-Type': type } }).formData(); }
      catch { if (received > REQUEST_LIMIT) fail('INVALID_DOCX_SIZE', '上傳資料超過 10 MB，請縮小文件。', 413); fail('INVALID_PDF_REQUEST', '上傳資料不完整，請重新選取 Word 文件。'); }
      if ([...form.keys()].some(key => !['file', 'name'].includes(key)) || form.getAll('file').length !== 1 || form.getAll('name').length > 1) fail('INVALID_PDF_REQUEST', '每次請只轉換一份 Word 文件。');
      const blob = form.get('file'), suppliedName = form.get('name');
      if (!(blob instanceof Blob) || (suppliedName != null && typeof suppliedName !== 'string')) fail('INVALID_PDF_REQUEST', '缺少完整的 Word 文件。');
      const result = await service({ blob, name: suppliedName || blob.name || '會議文件.docx', token: context.accessToken, signal: request.signal });
      return new Response(result.blob, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': contentDisposition(result.fileName), 'Content-Length': String(result.blob.size), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(result.cleanupSucceeded === false ? { 'X-Meeting-PDF-Temporary-Cleanup': 'pending' } : {}) } });
    } catch (error) { return errorResponse(error); }
  };
}
export const handleGooglePdf = createGooglePdfHandler();
