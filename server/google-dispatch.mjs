import { checkPdfFonts, PDF_FONT_POLICY } from './pdf-font-policy.mjs';
import { requireGoogleConnection, ensureSameOrigin, errorResponse, AppError } from './google-auth.mjs';

const ACCOUNT = 'ntut_sc@mail.ntut.edu.tw';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const LABELS = ['會議通知', '會議簽到', '成會單', '提案單', '決議單', '會議記錄'];
const FILE_LIMIT = 10 * 1024 * 1024, TOTAL_LIMIT = 28 * 1024 * 1024, MIME_LIMIT = 18 * 1024 * 1024;
const LEASE_MS = 5 * 60 * 1000;
const DRIVE = 'https://www.googleapis.com/drive/v3';
const ARCHIVE_ROOT = '1hDR3srjnlMMPnJTB3h2e3oUp83EN1x8t';
const PDF = 'application/pdf';
const ARCHIVE_SCOPES = ['https://www.googleapis.com/auth/drive'];
const enc = new TextEncoder();
const clean = value => typeof value === 'string' ? value.trim() : '';
const fail = (code, message, status = 400) => { throw new AppError(code, message, status); };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
async function sha256(value) {
  const bytes = typeof value === 'string' ? enc.encode(value) : value;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), item => item.toString(16).padStart(2, '0')).join('');
}
function safeName(value) { return clean(value).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '_').slice(0, 160) || '未命名檔案'; }
function email(value) {
  if (typeof value !== 'string' || value !== value.trim() || value.length > 254 || /[\s\r\n<>,;，；]/.test(value)) return '';
  const parts = value.split('@');
  if (parts.length !== 2 || !parts[0] || parts[0].length > 64 || parts[0].startsWith('.') || parts[0].endsWith('.') || parts[0].includes('..') || !/^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+$/.test(parts[0])) return '';
  const domain = parts[1].toLowerCase();
  if (domain.length > 253 || !domain.includes('.') || !domain.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return '';
  return parts[0].toLowerCase() + '@' + domain;
}
function text(value, max, label, optional = false) {
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim()) || /[\u0000\u000b\u000c]/.test(value)) fail('INVALID_MANIFEST', label + '格式無效。');
  return value;
}
function metadata(item, index, document) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) fail('INVALID_FILES', '檔案清單無效。');
  const allowed = document ? ['name', 'path', 'type', 'size', 'sha256'] : ['name', 'originalName', 'path', 'purpose', 'type', 'size', 'sha256'];
  if (Object.keys(item).some(key => !allowed.includes(key))) fail('INVALID_FILES', '檔案清單包含未知欄位。');
  const name = text(item.name, document ? 160 : 500, '檔名');
  if (document ? name !== safeName(name) || /[\u007f]/.test(name) : /[\/\\\u0000-\u001f\u007f]/.test(name) || name === '.' || name === '..') fail('INVALID_FILES', '檔名包含不允許的字元。');
  const type = text(item.type, 160, '檔案類型');
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(type) || /^application\/vnd\.google-apps\./i.test(type)) fail('INVALID_FILES', '檔案類型無效，請先匯出成一般附件。');
  if (!Number.isSafeInteger(item.size) || item.size < 0 || item.size > FILE_LIMIT || !/^[a-f0-9]{64}$/.test(item.sha256)) fail('INVALID_FILES', '檔案大小或識別碼無效。');
  const materialName = name.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_');
  const path = document ? '六寶/' + name : item.path;
  if (document ? item.path !== path : !['會議資料/' + materialName, '會議資料/附件-' + (index + 1) + '/' + materialName].includes(path)) fail('INVALID_FILES', '檔案順序或路徑不符。');
  if (document && (type !== DOCX || !name.endsWith('_' + LABELS[index] + '.docx') || item.size < 4)) fail('INCOMPLETE_DOCUMENTS', '必須包含六份完整的六寶 Word 文件。');
  const result = { name, path, type, size: item.size, sha256: item.sha256 };
  if (!document) { result.originalName = text(item.originalName, 500, '附件原檔名', true); result.purpose = text(item.purpose, 1000, '附件用途', true); }
  return result;
}
async function validateManifest(manifest, files) {
  if (!manifest || manifest.schema !== 'meeting-dispatch-request' || manifest.version !== 1 || manifest.status !== 'prepared' || !/^[a-f0-9]{64}$/.test(manifest.idempotencyKey)) fail('INVALID_MANIFEST', '寄送資料格式無效，請重新準備。');
  if (manifest.requestedAccount !== ACCOUNT) fail('ACCOUNT_MISMATCH', '歸檔與寄送帳號必須使用 ' + ACCOUNT + '。', 403);
  const meetingName = text(manifest.meetingName, 300, '會議名稱'), reference = text(manifest.reference, 200, '會議字號', true);
  const subject = text(manifest.subject, 250, '郵件主旨'), bodyText = text(manifest.bodyText, 30000, '郵件內容');
  if (/[\r\n\u007f\u0000-\u001f]/.test(subject)) fail('INVALID_RECIPIENTS', '郵件主旨不得包含控制字元。');
  if (!manifest.recipients || typeof manifest.recipients !== 'object') fail('INVALID_RECIPIENTS', '缺少收件人。');
  const recipients = {}, seen = new Set();
  for (const kind of ['to', 'cc', 'bcc']) {
    if (!Array.isArray(manifest.recipients[kind]) || manifest.recipients[kind].length > 100) fail('INVALID_RECIPIENTS', '收件人清單無效。');
    recipients[kind] = manifest.recipients[kind].map(value => { const normal = email(value); if (!normal || seen.has(normal)) fail('INVALID_RECIPIENTS', '收件地址無效或重複。'); seen.add(normal); return normal; });
  }
  if (!seen.size || seen.size > 100) fail('INVALID_RECIPIENTS', '請提供 1 至 100 個有效收件地址。');
  if (!Array.isArray(manifest.documents) || manifest.documents.length !== 6 || !Array.isArray(manifest.materials) || manifest.materials.length > 100) fail('INCOMPLETE_DOCUMENTS', '六寶或附件清單不完整。');
  const documents = manifest.documents.map((item, index) => metadata(item, index, true)), materials = manifest.materials.map((item, index) => metadata(item, index, false)), entries = [...documents, ...materials];
  if (files.length !== entries.length || new Set(entries.map(item => item.path.toLowerCase())).size !== entries.length) fail('INVALID_FILES', '上傳的檔案數量或檔名不符。');
  const totalBytes = entries.reduce((sum, item) => sum + item.size, 0);
  if (totalBytes > TOTAL_LIMIT) fail('FILES_TOO_LARGE', '六寶與附件合計不得超過 28 MB。', 413);
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index], file = files[index];
    if (!(file instanceof Blob) || typeof file.name !== 'string' || file.name !== entry.name || file.size !== entry.size || file.type !== entry.type) fail('FILE_MISMATCH', '上傳檔案與清單不符，請重新準備。');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (await sha256(bytes) !== entry.sha256 || (index < 6 && (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4))) fail('FILE_MISMATCH', '檔案內容驗證失敗，請重新準備。');
  }
  const key = await sha256(stable({ meetingName, reference, requestedAccount: ACCOUNT, recipients, subject, bodyText, documents, materials }));
  if (key !== manifest.idempotencyKey) fail('FINGERPRINT_MISMATCH', '寄送內容識別碼不符，請重新準備。');
  const encoded = Math.ceil(totalBytes / 3) * 4;
  return { key, meetingName, reference, subject, bodyText, recipients, documents, materials, entries, totalBytes, needsCloudLink: encoded + Math.ceil(encoded / 76) * 2 + 8192 + entries.length * 2048 > MIME_LIMIT };
}
function base64(bytes) {
  let binary = ''; for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  return btoa(binary);
}
const encodedText = value => base64(enc.encode(value));
const folded = value => value.match(/.{1,76}/g)?.join('\r\n') || '';
function encodedHeader(value) {
  const parts = []; let chunk = '';
  for (const char of value) { if (enc.encode(chunk + char).length > 42) { parts.push('=?UTF-8?B?' + encodedText(chunk) + '?='); chunk = ''; } chunk += char; }
  if (chunk) parts.push('=?UTF-8?B?' + encodedText(chunk) + '?=');
  return parts.join('\r\n ');
}
function filenameParameter(name) {
  const encoded = encodeURIComponent(name).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  if (encoded.length <= 60) return "filename*=UTF-8''" + encoded;
  const chunks = []; let chunk = '';
  for (const token of encoded.match(/%[A-Fa-f0-9]{2}|./g) || []) { if (chunk.length + token.length > 60) { chunks.push(chunk); chunk = ''; } chunk += token; }
  if (chunk) chunks.push(chunk);
  return chunks.map((value, index) => 'filename*' + index + '*=' + (index === 0 ? "UTF-8''" : '') + value).join(';\r\n ');
}
async function makeMime(plan, files, options = {}) {
  const boundary = 'meeting_' + plan.key.slice(0, 32), mode = options.folderUrl ? 'drive_link' : 'attachments';
  const to = plan.recipients.to.length ? plan.recipients.to : [ACCOUNT];
  const headers = ['From: ' + ACCOUNT, 'To: ' + to.join(',\r\n '), ...(plan.recipients.cc.length ? ['Cc: ' + plan.recipients.cc.join(',\r\n ')] : []), ...(plan.recipients.bcc.length ? ['Bcc: ' + plan.recipients.bcc.join(',\r\n ')] : []), 'Subject: ' + encodedHeader(plan.subject), 'Date: ' + new Date(options.now || Date.now()).toUTCString(), 'Message-ID: <' + plan.key + '@meeting.ntut-sc.local>', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="' + boundary + '"'];
  const body = plan.bodyText + (options.folderUrl ? '\n\n六寶與會議附件超過郵件附件限制，請使用已授權的雲端資料夾：\n' + options.folderUrl + '\n請使用收件地址所屬的 Google 帳號開啟。' : '');
  const parts = [headers.join('\r\n') + '\r\n\r\n--' + boundary + '\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + folded(encodedText(body)) + '\r\n'];
  const chunkBytes = 57 * 1024; // Each complete chunk is exactly 1,024 MIME lines.
  if (mode === 'attachments') for (let index = 0; index < files.length; index++) {
    const entry = plan.entries[index];
    const original = encodedHeader(entry.name);
    parts.push('--' + boundary + '\r\nContent-Type: ' + entry.type + '; name="' + original + '"\r\nContent-Disposition: attachment; filename="' + original + '"; ' + filenameParameter(entry.name) + '\r\nContent-Transfer-Encoding: base64\r\n\r\n');
    for (let offset = 0; offset < entry.size; offset += chunkBytes) {
      const bytes = new Uint8Array(await files[index].slice(offset, offset + chunkBytes).arrayBuffer());
      parts.push(enc.encode(folded(base64(bytes)) + '\r\n'));
    }
    if (!entry.size) parts.push('\r\n');
  }
  parts.push('--' + boundary + '--\r\n');
  // Gmail's media-upload endpoint accepts the RFC822 body directly. A chunked
  // Blob avoids the second whole-message base64/JSON copy in a 128 MB worker.
  const mime = new Blob(parts, { type: 'message/rfc822' });
  if (mime.size > MIME_LIMIT) fail('MIME_TOO_LARGE', '郵件內容超過大小限制，尚未寄出。', 413);
  return { body: mime, size: mime.size, mode };
}

function changes(result) { return Number(result?.meta?.changes ?? result?.changes ?? 0); }
function storedPlan(job) { try { const value = JSON.parse(job.plan_json || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; } }
function jobView(job) {
  const status = job.status === 'send_pending' && Number(job.lock_until) < Date.now() ? 'send_uncertain' : job.status;
  const saved = storedPlan(job), receipt = saved.receipt || {};
  return { ok: true, status, fingerprint: job.fingerprint, folderUrl: job.folder_url || '', messageId: job.message_id || '', sentAt: job.sent_at || null, updatedAt: job.updated_at, deliveryMode: saved.deliveryMode || '', documentFormat: saved.version === 2 ? 'pdf' : '', receiptStatus: receipt.status || 'unknown', receiptUrls: receipt.pendingWritten ? { json: 'https://drive.google.com/file/d/' + receipt.jsonId + '/view', html: 'https://drive.google.com/file/d/' + receipt.htmlId + '/view' } : { json: '', html: '' }, safeToRetry: ['failed', 'archived'].includes(status), ...(job.error_code ? { errorCode: job.error_code } : {}) };
}
function historyView(job) {
  const saved = storedPlan(job), known = saved.version === 2 || saved.legacyRecovered === true, knownFiles = saved.version === 2 || saved.legacyFileIdsVerified === true, missing = saved.legacyMetadataMissing === true || !known || (saved.legacyRecovered === true && !knownFiles);
  const documents = knownFiles && Array.isArray(saved.documents) ? saved.documents : [], materials = knownFiles && Array.isArray(saved.materials) ? saved.materials : [];
  const fileListState = saved.version === 2 ? documents.length || materials.length ? 'ready' : 'not_archived' : !knownFiles ? 'missing_ids' : saved.legacyFileListComplete === true ? 'ready' : documents.length || materials.length ? 'partial' : 'pending';
  return { ...jobView(job), meetingName: known ? clean(saved.meetingName) : '', reference: known ? clean(saved.reference) : '', subject: clean(saved.subject), cc: known && Array.isArray(saved.cc) ? saved.cc : [], documents, materials, fileListState, folderTrashed: saved.legacyFolderTrashed === true, fileListNotice: saved.legacyFileListNotice || (saved.legacyFolderTrashed === true ? '查詢時，原會議資料夾位於垃圾桶；仍顯示當次寄送檔名，不會自動還原或重寄。' : '') || (fileListState === 'pending' ? '當次檔案識別碼已保存，檔名尚待從 Google Drive 還原。可按「更新紀錄」重試。' : fileListState === 'missing_ids' ? '舊紀錄未保存可核對的當次檔案識別碼，無法確認寄出清單。' : fileListState === 'not_archived' ? '本次尚未完成歸檔，沒有已確認的檔案清單。' : ''), legacyMetadataMissing: missing, metadataOrigin: saved.metadataOrigin || {}, ccKnown: saved.version === 2 || saved.ccKnown === true, metadataNotice: saved.legacyFileListNotice || (missing ? '部分舊寄送資料仍待從原始來源還原，未確認欄位留空。' : saved.legacyRecovered ? '舊紀錄已依已知 Gmail 回執與當次存檔 ID 補回；顯示雲端目前檔名，未讀取郵件正文。' : '') };
}
function headerEmails(value) {
  if (typeof value !== 'string' || value.length > 32000) return { addresses: [], complete: false };
  value = value.replace(/\r?\n[ \t]+/g, ' '); if (/[\r\n\u0000]/.test(value)) return { addresses: [], complete: false };
  const tokens = []; let token = '', quote = false, escaped = false, angle = false, comment = 0;
  for (const char of value) {
    if (escaped) { if (!comment) token += char; escaped = false; continue; }
    if (char === '\\' && (quote || comment)) { if (!comment) token += char; escaped = true; continue; }
    if (comment) { if (char === '(') comment++; if (char === ')') comment--; continue; }
    if (char === '(' && !quote && !angle) { comment = 1; continue; }
    if (char === '"') quote = !quote;
    if (!quote && char === '<') angle = true; if (!quote && char === '>') angle = false;
    if (!quote && !angle && (char === ',' || char === ';')) { tokens.push(token.trim()); token = ''; continue; }
    if (!quote && !angle && char === ':' && !token.includes('@')) { token = ''; continue; }
    token += char;
  }
  if (token.trim()) tokens.push(token.trim());
  const addresses = [], seen = new Set(); let complete = !quote && !angle && !comment && !escaped;
  for (const part of tokens.filter(Boolean)) { const matches = [...part.matchAll(/<([^<>]+)>/g)]; const address = email((matches.length === 1 ? matches[0][1] : part).trim()); if (!address || matches.length > 1) { complete = false; continue; } if (!seen.has(address)) { seen.add(address); addresses.push(address); } }
  if (addresses.length > 100) return { addresses: [], complete: false };
  return { addresses, complete };
}
function decodedHeader(value) {
  return String(value || '').replace(/(\?=)[ \t\r\n]+(?==\?)/g, '$1').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (whole, charset, mode, data) => { try { const binary = mode.toLowerCase() === 'b' ? atob(data) : data.replace(/_/g, ' ').replace(/=([a-f0-9]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16))); return new TextDecoder(charset, { fatal: true }).decode(Uint8Array.from(binary, char => char.charCodeAt(0))); } catch { return whole; } }).replace(/[\r\n]+/g, ' ').slice(0, 1000);
}
const htmlEscape = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
function receiptFiles(job, saved) {
  const record = { schema: 'meeting-dispatch-receipt', version: 1, fingerprint: job.fingerprint, status: job.status === 'sent' ? 'sent' : 'pending', account: ACCOUNT, meetingName: saved.meetingName, reference: saved.reference, subject: saved.subject, to: saved.to, cc: saved.cc, documents: saved.documents || [], materials: saved.materials || [], folderUrl: job.folder_url || '', requestedAt: job.created_at || null, sentAt: job.status === 'sent' ? job.sent_at : null, sentAtBasis: job.status === 'sent' ? 'Google 寄送成功回覆後的伺服器時間' : '', gmailMessageId: job.status === 'sent' ? job.message_id : '', deliveryMode: saved.deliveryMode || '' };
  const values = [['會議名稱', record.meetingName], ['會議字號', record.reference], ['寄送狀態', record.status === 'sent' ? 'Google 已確認寄出' : '準備寄送，尚未確認寄出'], ['寄件帳號', ACCOUNT], ['收件人', (record.to || []).join('、')], ['副本 CC', (record.cc || []).join('、')], ['郵件主旨', record.subject], ['實際寄出時間', record.sentAt ? new Date(record.sentAt).toISOString() : ''], ['Gmail 回執 ID', record.gmailMessageId], ['歸檔資料夾', record.folderUrl]];
  const html = '<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>會議資料寄送紀錄</title><style>body{font:16px sans-serif;line-height:1.7;max-width:960px;margin:40px auto;padding:0 24px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccd4d8;padding:8px;text-align:left;word-break:break-word}th{width:160px}h1{font-size:26px}</style><h1>會議資料寄送紀錄</h1><table>' + values.map(([label, value]) => '<tr><th>' + htmlEscape(label) + '</th><td>' + htmlEscape(value) + '</td></tr>').join('') + '</table><h2>六寶與文件</h2><ul>' + record.documents.map(file => '<li>' + htmlEscape(file.name) + '</li>').join('') + '</ul><h2>會議附件</h2><ul>' + record.materials.map(file => '<li>' + htmlEscape(file.name) + '</li>').join('') + '</ul><p>辨識碼：' + htmlEscape(record.fingerprint) + '</p></html>';
  const stem = '寄送紀錄_' + job.fingerprint.slice(0, 12);
  return [{ id: saved.receipt.jsonId, name: stem + '.json', type: 'application/json', blob: new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }) }, { id: saved.receipt.htmlId, name: stem + '.html', type: 'text/html', blob: new Blob([html], { type: 'text/html' }) }];
}

export async function validatePreparedPdfs(manifest,preparedFiles,plan,check=checkPdfFonts,allowLegacy=false){
 if(manifest.pdfFontPolicy===PDF_FONT_POLICY&&Array.isArray(manifest.preparedPdfs)&&manifest.preparedPdfs.length===6&&preparedFiles.length===6){
  plan.preparedPdfs=[];
  for(let index=0;index<6;index++){
   const descriptor=manifest.preparedPdfs[index],blob=preparedFiles[index],source=plan.documents[index],name=source.name.replace(/\.docx$/i,'.pdf');
   if(!descriptor||descriptor.name!==name||descriptor.type!==PDF||descriptor.sourceSha256!==source.sha256||!(blob instanceof Blob)||blob.size!==descriptor.size||blob.size>FILE_LIMIT||descriptor.sha256!==await sha256(await blob.arrayBuffer()))fail('INVALID_PREPARED_PDF','指定字型 PDF 與本次 Word 不符，尚未寄出。');
   await check(blob);plan.preparedPdfs.push({blob,name});
  }
 }else if(!allowLegacy)fail('PDF_FONT_POLICY','請更新網站並設定「PDF 指定字型」，完成標楷體與 Times New Roman 的 PDF 後再寄送。');
}

/** Test dependencies are explicit; production uses only the server-side Google session. */
export function createGoogleDispatcher(dependencies = {}) {
  const auth = dependencies.requireGoogleConnection || requireGoogleConnection, sameOrigin = dependencies.ensureSameOrigin || ensureSameOrigin;
  const doFetch = dependencies.fetch || ((...args) => fetch(...args));
  const now = dependencies.now || Date.now;
  const random = dependencies.randomUUID || (() => crypto.randomUUID());
  let pdfService;
  const convertPdf = dependencies.convertDocxToPdf || (async options => { if (!pdfService) pdfService = (await import('./google-pdf.mjs')).createGooglePdfService({ fetch: doFetch }); return pdfService.convertDocxToPdf(options); });
  async function api(url, token, init = {}) {
    const endpoint = new URL(url);
    if (endpoint.hostname === 'www.googleapis.com' && (/^\/drive\/v3\/files(?:\/|$)/.test(endpoint.pathname) || /^\/upload\/drive\/v3\/files(?:\/|$)/.test(endpoint.pathname)) && !endpoint.pathname.endsWith('/generateIds') && init.method !== 'PUT') {
      endpoint.searchParams.set('supportsAllDrives', 'true');
      if (endpoint.pathname === '/drive/v3/files' && (!init.method || init.method === 'GET')) endpoint.searchParams.set('includeItemsFromAllDrives', 'true');
      url = endpoint.href;
    }
    let response;
    try { response = await doFetch(url, { ...init, headers: { Authorization: 'Bearer ' + token, ...init.headers }, redirect: 'manual', signal: AbortSignal.timeout(45000) }); }
    catch { const error = new AppError('GOOGLE_NETWORK', 'Google 服務連線中斷，歸檔進度已保留。', 502); error.network = true; throw error; }
    // Workers supports manual/follow redirect modes. Never forward the bearer
    // token to a Location target. A Gmail redirect remains an uncertain send.
    if (response.status >= 300 && response.status < 400) { const error = new AppError('GOOGLE_REDIRECT', 'Google 服務回傳未預期的重新導向，系統已停止作業。', 502); error.googleStatus = response.status; throw error; }
    if (!response.ok) {
      // Keep only fixed provider error identifiers, never raw provider messages,
      // request headers, account data, or tokens in user-visible diagnostics.
      let detail = {}; try { detail = await response.json() || {}; } catch { /* Non-JSON Google errors still have an HTTP status. */ }
      const allowed = new Set(['SERVICE_DISABLED','accessNotConfigured','ACCESS_TOKEN_SCOPE_INSUFFICIENT','insufficientPermissions','PERMISSION_DENIED','forbidden','domainPolicy','appNotAuthorizedToFile','rateLimitExceeded','userRateLimitExceeded','dailyLimitExceeded','storageQuotaExceeded','notFound']);
      const reasons = [...(Array.isArray(detail.error?.details) ? detail.error.details.map(item => item.reason) : []), ...(Array.isArray(detail.error?.errors) ? detail.error.errors.map(item => item.reason) : []), detail.error?.status];
      const reason = reasons.find(value => value === 'SERVICE_DISABLED' || value === 'accessNotConfigured') || reasons.find(value => allowed.has(value)) || '';
      const drive = new URL(url).pathname.includes('/drive/v3/');
      let message = response.status === 401 ? 'Google 授權已失效，請重新連接指定帳號。' : 'Google 服務未完成要求（HTTP ' + response.status + '），請稍後確認狀態。';
      if (drive && ['SERVICE_DISABLED','accessNotConfigured'].includes(reason)) message = 'Google Cloud 專案尚未啟用 Google Drive API，請先啟用後再更新紀錄或歸檔。';
      else if (['ACCESS_TOKEN_SCOPE_INSUFFICIENT','insufficientPermissions'].includes(reason)) message = 'Google 權限不足，請更新學校帳號授權後再試。';
      else if (drive && response.status === 404) message = '當次雲端資料目前無法讀取，可能已移除，或學校帳號沒有存取權限。';
      else if (drive && response.status === 403) message = 'Google Drive 拒絕存取（HTTP 403），請確認學校帳號的檔案權限及管理員政策。';
      else if (response.status === 429 || ['rateLimitExceeded','userRateLimitExceeded','dailyLimitExceeded'].includes(reason)) message = 'Google 服務暫時達到使用量限制，請稍後更新紀錄。';
      const error = new AppError(response.status === 401 ? 'GOOGLE_REAUTHORIZE' : 'GOOGLE_API_ERROR', message, 502); error.googleStatus = response.status; error.googleReason = reason; throw error;
    }
    return response;
  }
  const getJob = (db, owner, key) => db.prepare('SELECT * FROM meeting_dispatch_jobs WHERE owner_id = ? AND fingerprint = ?').bind(owner, key).first();
  async function generatedIds(count, token) {
    const generated = await (await api(DRIVE + '/files/generateIds?count=' + count + '&space=drive&type=files', token)).json();
    if (!Array.isArray(generated.ids) || generated.ids.length !== count || new Set(generated.ids).size !== count || generated.ids.some(id => !/^[A-Za-z0-9_-]{8,200}$/.test(id))) fail('INVALID_DRIVE_IDS', 'Google 歸檔識別碼無效，尚未上傳或寄出。', 502);
    return generated.ids;
  }
  async function meetingFolder(db, owner, plan, token) {
    const root = await (await api(DRIVE + '/files/' + ARCHIVE_ROOT + '?fields=id,mimeType,trashed,capabilities(canAddChildren)', token)).json();
    if (root.trashed || root.mimeType !== 'application/vnd.google-apps.folder' || root.capabilities?.canAddChildren !== true) fail('ARCHIVE_ROOT_UNAVAILABLE', '無法寫入指定歸檔資料夾，請確認學校帳號權限。', 403);
    const meetingKey = await sha256(stable({ reference: plan.reference.trim(), meetingName: plan.meetingName.trim() })), name = safeName([plan.reference, plan.meetingName].filter(Boolean).join('_'));
    let cached = await db.prepare('SELECT folder_id FROM meeting_archive_folders WHERE owner_id = ? AND meeting_key = ?').bind(owner, meetingKey).first();
    if (!cached) {
      const quoted = value => String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const names = [...new Set([name, ...(plan.reference ? [safeName(plan.reference)] : []), safeName(plan.meetingName)])];
      const q = "'" + ARCHIVE_ROOT + "' in parents and trashed = false and mimeType = 'application/vnd.google-apps.folder' and (" + names.map(value => "name = '" + quoted(value) + "'").join(' or ') + " or appProperties has { key='meetingKey' and value='" + meetingKey + "' })";
      const found = await (await api(DRIVE + '/files?q=' + encodeURIComponent(q) + '&pageSize=100&fields=files(id,name,appProperties),nextPageToken', token)).json();
      if (!Array.isArray(found.files) || found.nextPageToken) fail('ARCHIVE_CONFLICT', '會議資料夾搜尋結果無法確定，尚未寄出。', 409);
      const primary = found.files.filter(file => file.appProperties?.meetingKey === meetingKey || file.name === name), candidates = primary.length ? primary : found.files;
      if (candidates.length > 1) fail('ARCHIVE_CONFLICT', '指定歸檔區有多個同名會議資料夾，請先確認後再寄送。', 409);
      const id = candidates.length ? candidates[0].id : (await generatedIds(1, token))[0];
      if (!/^[A-Za-z0-9_-]{8,200}$/.test(id || '')) fail('ARCHIVE_CONFLICT', '會議資料夾識別碼無效。', 409);
      await db.prepare('INSERT OR IGNORE INTO meeting_archive_folders (owner_id, meeting_key, folder_id, created_at) VALUES (?, ?, ?, ?)').bind(owner, meetingKey, id, now()).run();
      cached = await db.prepare('SELECT folder_id FROM meeting_archive_folders WHERE owner_id = ? AND meeting_key = ?').bind(owner, meetingKey).first();
    }
    if (!cached?.folder_id) fail('DATABASE_UNAVAILABLE', '會議歸檔資料夾無法儲存。', 503);
    let existing;
    try { existing = await (await api(DRIVE + '/files/' + encodeURIComponent(cached.folder_id) + '?fields=id,name,mimeType,trashed,parents,appProperties', token)).json(); }
    catch (error) { if (error.googleStatus !== 404) throw error; }
    if (existing) {
      if (existing.trashed || existing.mimeType !== 'application/vnd.google-apps.folder' || !existing.parents?.includes(ARCHIVE_ROOT) || (existing.appProperties?.meetingKey && existing.appProperties.meetingKey !== meetingKey)) fail('ARCHIVE_CONFLICT', '會議資料夾已移動或變更，尚未寄出。', 409);
    } else {
      try { await api(DRIVE + '/files?fields=id', token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: cached.folder_id, name, mimeType: 'application/vnd.google-apps.folder', parents: [ARCHIVE_ROOT], appProperties: { meetingKey } }) }); }
      catch (error) { if (error.googleStatus !== 409) throw error; const raced = await (await api(DRIVE + '/files/' + encodeURIComponent(cached.folder_id) + '?fields=id,mimeType,trashed,parents,appProperties', token)).json(); if (raced.trashed || raced.mimeType !== 'application/vnd.google-apps.folder' || !raced.parents?.includes(ARCHIVE_ROOT) || raced.appProperties?.meetingKey !== meetingKey) fail('ARCHIVE_CONFLICT', '另一個會議歸檔作業的資料夾不符。', 409); }
    }
    return cached.folder_id;
  }
  async function upload(entry, file, id, folderId, plan, token) {
    try {
      const response = await api(DRIVE + '/files/' + encodeURIComponent(id) + '?fields=id,size,trashed,parents,appProperties,sha256Checksum', token), current = await response.json();
      if (current.trashed || !current.parents?.includes(folderId) || Number(current.size) !== entry.size || current.appProperties?.meetingSha256 !== entry.sha256 || current.appProperties?.meetingFingerprint !== plan.key || (current.sha256Checksum && current.sha256Checksum !== entry.sha256)) fail('ARCHIVE_CONFLICT', '已歸檔檔案與本次內容不符，尚未寄出。', 409);
      return;
    } catch (error) { if (error.googleStatus !== 404) throw error; }
    const metadata = { id, name: entry.name, mimeType: entry.type, parents: [folderId], appProperties: { meetingFingerprint: plan.key, meetingSha256: entry.sha256, ...(entry.sourceSha256 ? { meetingSourceSha256: entry.sourceSha256 } : {}) } };
    // Resumable upload is recommended for files larger than 5 MB; the generated ID
    // is persisted before any upload, so a lost response cannot create a duplicate.
    if (entry.size > 5 * 1024 * 1024) {
      const response = await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', token, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': entry.type, 'X-Upload-Content-Length': String(entry.size) }, body: JSON.stringify(metadata) });
      const location = response.headers.get('Location');
      if (!location || !/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?/.test(location)) fail('INVALID_UPLOAD_SESSION', 'Google 未提供有效上傳位址，尚未寄出。', 502);
      await api(location, token, { method: 'PUT', headers: { 'Content-Type': entry.type, 'Content-Length': String(entry.size) }, body: file });
    } else {
      const boundary = 'drive_' + random().replace(/-/g, '');
      const body = new Blob(['--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(metadata) + '\r\n--' + boundary + '\r\nContent-Type: ' + entry.type + '\r\n\r\n', file, '\r\n--' + boundary + '--\r\n']);
      await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', token, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body });
    }
  }
  async function archivedPdf(id, source, folderId, plan, token) {
    let info;
    try { info = await (await api(DRIVE + '/files/' + encodeURIComponent(id) + '?fields=id,name,mimeType,size,trashed,parents,appProperties,sha256Checksum', token)).json(); }
    catch (error) { if (error.googleStatus === 404) return null; throw error; }
    const name = source.name.replace(/\.docx$/i, '.pdf');
    if (info.trashed || info.mimeType !== PDF || info.name !== name || !info.parents?.includes(folderId) || info.appProperties?.meetingFingerprint !== plan.key || info.appProperties?.meetingSourceSha256 !== source.sha256 || !/^[a-f0-9]{64}$/.test(info.appProperties?.meetingSha256 || '') || !Number.isSafeInteger(Number(info.size)) || Number(info.size) < 5 || Number(info.size) > FILE_LIMIT) fail('ARCHIVE_CONFLICT', '已歸檔 PDF 與本次 Word 來源不符，尚未寄出。', 409);
    const response = await api(DRIVE + '/files/' + encodeURIComponent(id) + '?alt=media', token);
    if (!response.body || Number(response.headers.get('Content-Length') || 0) > FILE_LIMIT) fail('PDF_TOO_LARGE', '已歸檔 PDF 超過 10 MB，尚未寄出。', 413);
    let received = 0;
    const stream = response.body.pipeThrough(new TransformStream({ transform(chunk, controller) { received += chunk.byteLength; if (received > FILE_LIMIT) controller.error(new AppError('PDF_TOO_LARGE', '已歸檔 PDF 超過 10 MB，尚未寄出。', 413)); else controller.enqueue(chunk); } }));
    const blob = await new Response(stream).blob(), bytes = new Uint8Array(await blob.arrayBuffer()), hash = await sha256(bytes);
    if (blob.size !== Number(info.size) || blob.size > FILE_LIMIT || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-' || hash !== info.appProperties.meetingSha256 || (info.sha256Checksum && info.sha256Checksum !== hash)) fail('ARCHIVE_CONFLICT', '已歸檔 PDF 內容驗證失敗，尚未寄出。', 409);
    return { entry: { name, path: '六寶PDF/' + name, type: PDF, size: blob.size, sha256: hash, sourceSha256: source.sha256 }, file: new File([blob], name, { type: PDF }) };
  }
  async function writeReceipts(job, saved, token, update) {
    for (const item of receiptFiles(job, saved)) {
      const hash = await sha256(await item.blob.arrayBuffer()); let existing;
      try { existing = await (await api(DRIVE + '/files/' + item.id + '?fields=id,name,mimeType,trashed,parents,appProperties', token)).json(); }
      catch (error) { if (error.googleStatus !== 404) throw error; }
      if (existing) {
        if (existing.trashed || existing.name !== item.name || existing.mimeType !== item.type || !existing.parents?.includes(job.folder_id) || existing.appProperties?.meetingFingerprint !== job.fingerprint) fail('ARCHIVE_CONFLICT', '寄送紀錄檔已移動或變更，請由管理者確認。', 409);
        const boundary = 'receipt_' + random().replace(/-/g, ''), metadata = { name: item.name, mimeType: item.type, appProperties: { meetingFingerprint: job.fingerprint, meetingSha256: hash } };
        const body = new Blob(['--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(metadata) + '\r\n--' + boundary + '\r\nContent-Type: ' + item.type + '\r\n\r\n', item.blob, '\r\n--' + boundary + '--\r\n']);
        await api('https://www.googleapis.com/upload/drive/v3/files/' + item.id + '?uploadType=multipart&fields=id', token, { method: 'PATCH', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body });
      } else await upload({ name: item.name, type: item.type, size: item.blob.size, sha256: hash }, item.blob, item.id, job.folder_id, { key: job.fingerprint }, token);
    }
    saved.receipt.pendingWritten = true; saved.receipt.status = job.status === 'sent' ? 'complete' : 'pending'; saved.receipt.errorCode = ''; saved.receipt.updatedAt = now();
    await update({ plan_json: JSON.stringify(saved) });
  }
  async function recoverLegacy(job, context, db, budget, force = false) {
    const previous = storedPlan(job), currentVersion = previous.legacyFileFilterVersion === 3;
    if (previous.version === 2 || job.status !== 'sent' || !/^[A-Za-z0-9_-]{1,200}$/.test(job.message_id || '') || context.historyReady !== true || (!force && currentVersion && !previous.legacyContinue && previous.legacyRecoveryAttemptedAt && now() - previous.legacyRecoveryAttemptedAt < 300000)) return job;
    let knownIds = null;
    try { const stored = JSON.parse(job.files_json || 'null'); if (Array.isArray(stored) && stored.length > 0 && stored.length <= 106 && stored.every(item => item && /^[A-Za-z0-9_-]{8,200}$/.test(item.id || '') && item.uploaded !== false) && new Set(stored.map(item => item.id)).size === stored.length) knownIds = new Set(stored.map(item => item.id)); } catch { /* No saved IDs means no attributable send-file list. */ }
    const keepFiles = !!knownIds && previous.legacyFileIdsVerified === true;
    const oldFiles = keepFiles ? [...(Array.isArray(previous.documents) ? previous.documents : []), ...(Array.isArray(previous.materials) ? previous.materials : [])].filter(file => file && knownIds.has(file.driveFileId) && typeof file.name === 'string') : [];
    const recovered = { ...previous, version: 3, legacyRecovered: previous.legacyRecovered === true, legacyRecoveryAttemptedAt: now(), legacyFileFilterVersion: 3, legacyFileIdsVerified: !!knownIds, legacyFileListNotice: knownIds ? '' : '舊紀錄未保存可核對的當次檔案識別碼，無法確認寄出清單；未確認欄位留空。', meetingName: clean(previous.meetingName), reference: clean(previous.reference), cc: Array.isArray(previous.cc) ? previous.cc : [], documents: [], materials: [], metadataOrigin: previous.metadataOrigin || {}, legacyContinue: false };
    const issues = [], read = async url => {
      if (budget.remaining <= 0) { const error = new Error('Bounded history read'); error.budget = true; throw error; }
      budget.remaining--; return (await api(url, context.accessToken)).json();
    };
    const readDrive = async (url, expectedId) => {
      const endpoint = new URL(url); if (budget.defaultMetadata) endpoint.searchParams.delete('fields');
      let value;
      try { value = await read(endpoint.href); }
      catch (error) { if (error instanceof AppError || error.budget) throw error; }
      const valid = data => data && data.id === expectedId && typeof data.name === 'string' && data.name && typeof data.mimeType === 'string';
      if (!valid(value) && endpoint.searchParams.has('fields')) {
        // Some Drive responses omit fields despite a partial response mask.
        // Retry this same saved ID with Google's standard metadata projection.
        // Never search by name or accept a response for a different ID.
        budget.defaultMetadata = true; endpoint.searchParams.delete('fields'); value = await read(endpoint.href);
      }
      if (!valid(value)) {
        const error = new Error('Incomplete Drive metadata');
        error.metadataShape = { type: Array.isArray(value) ? 'array' : typeof value, idMatches: value?.id === expectedId, hasName: typeof value?.name === 'string', hasMimeType: typeof value?.mimeType === 'string', keys: value && typeof value === 'object' ? Object.keys(value).filter(key => ['kind','id','name','mimeType','error','files','data','result','body','content','status','response','code','message'].includes(key)) : [] };
        throw error;
      }
      return value;
    };
    const issue = (source, error) => {
      if (error.budget) { recovered.legacyContinue = true; return; }
      const item = { source, code: error instanceof AppError ? error.code : 'METADATA_INVALID', status: Number.isSafeInteger(error.googleStatus) ? error.googleStatus : null, reason: error.googleReason || '', ...(error.metadataShape ? { metadataShape: error.metadataShape } : {}) };
      issues.push(item);
      if (source === 'file') recovered.legacyFileListNotice = error instanceof AppError ? error.message : 'Google Drive 回傳的檔案資料不完整，檔名尚待還原。';
    };
    let mailComplete = recovered.ccKnown === true;
    if (!mailComplete) try {
      const message = await read('https://gmail.googleapis.com/gmail/v1/users/me/messages/' + encodeURIComponent(job.message_id) + '?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date');
      if (!Array.isArray(message.payload?.headers)) throw new Error('Missing metadata');
      const header = name => message.payload.headers.filter(item => String(item.name).toLowerCase() === name).map(item => typeof item.value === 'string' ? item.value : '').join(', ');
      const from = headerEmails(header('from'));
      if (!from.complete || from.addresses.length !== 1 || from.addresses[0] !== ACCOUNT) throw new Error('Sender mismatch');
      const cc = headerEmails(header('cc')), to = headerEmails(header('to'));
      recovered.cc = cc.addresses; recovered.ccKnown = cc.complete; mailComplete = cc.complete; recovered.to = to.addresses; recovered.subject = decodedHeader(header('subject')); recovered.originalDateHeader = clean(header('date')).slice(0, 200);
      recovered.metadataOrigin = { ...recovered.metadataOrigin, cc: 'gmail_metadata', subject: 'gmail_metadata' }; recovered.legacyRecovered = true;
    } catch (error) { issue('mail', error); }
    if (!recovered.meetingName && /^[A-Za-z0-9_-]{8,200}$/.test(job.folder_id || '')) try {
      const folder = await readDrive(DRIVE + '/files/' + encodeURIComponent(job.folder_id) + '?fields=id,name,mimeType,trashed&supportsAllDrives=true', job.folder_id);
      if (folder.mimeType !== 'application/vnd.google-apps.folder' || typeof folder.name !== 'string') throw new Error('Folder unavailable');
      recovered.legacyFolderTrashed = folder.trashed === true;
      const separator = folder.name.indexOf('_'); recovered.reference = separator > 0 ? folder.name.slice(0, separator) : ''; recovered.meetingName = separator > 0 ? folder.name.slice(separator + 1) : folder.name;
      recovered.metadataOrigin = { ...recovered.metadataOrigin, meetingName: 'drive_folder', reference: 'drive_folder' }; recovered.legacyRecovered = true;
    } catch (error) { issue('folder', error); }
    // Read only IDs saved for this exact send. Folder listing is unnecessary:
    // files remain attributable even if their containing folder moved or vanished.
    const actual = new Map(oldFiles.map(file => [file.driveFileId, file]));
    const missingIds = [];
    if (knownIds) for (const id of knownIds) {
      if (actual.has(id)) continue;
      if (budget.remaining <= 0) { recovered.legacyContinue = true; break; }
      try {
        const file = await readDrive(DRIVE + '/files/' + encodeURIComponent(id) + '?fields=id,name,mimeType,size,trashed&supportsAllDrives=true', id);
        if (file.id !== id || typeof file.name !== 'string' || !file.name || file.mimeType === 'application/vnd.google-apps.folder') throw new Error('File unavailable');
        // Trash status does not erase evidence of what this older send contained.
        // Keep its readable filename and clearly label its lookup-time state.
        actual.set(id, { name: file.name, type: clean(file.mimeType), size: Number.isSafeInteger(Number(file.size)) && Number(file.size) >= 0 ? Number(file.size) : null, format: file.mimeType === DOCX ? 'Word' : file.mimeType === PDF ? 'PDF' : '', driveFileId: id, lookupTrashed: file.trashed === true, url: 'https://drive.google.com/file/d/' + id + '/view' });
      } catch (error) {
        issue('file', error); missingIds.push(id);
        // Authentication, quota and service failures usually affect all IDs;
        // stop immediately. Missing individual files do not hide readable ones.
        if (error.googleStatus !== 404 && error.message !== 'File unavailable') break;
      }
    }
    const ordered = knownIds ? [...knownIds].filter(id => actual.has(id)).map(id => actual.get(id)) : [];
    const isDocument = file => LABELS.some(label => file.name.endsWith('_' + label + '.docx') || file.name.endsWith('_' + label + '.pdf'));
    recovered.documents = ordered.filter(isDocument); recovered.materials = ordered.filter(file => !isDocument(file) && !/^寄送紀錄_.*\.(?:json|html)$/.test(file.name));
    const driveComplete = !!knownIds && actual.size === knownIds.size;
    recovered.legacyFileListComplete = driveComplete; recovered.legacyRecoveryIssues = issues;
    recovered.metadataOrigin = { ...recovered.metadataOrigin, files: knownIds ? 'drive_file_ids' : 'unknown' };
    if (actual.size) recovered.legacyRecovered = true;
    if (driveComplete) recovered.legacyFileListNotice = '';
    else if (recovered.legacyContinue && !issues.some(item => item.source === 'file')) recovered.legacyFileListNotice = '正在依當次檔案識別碼還原清單；請再按「更新紀錄」接續讀取，不會重新寄信。';
    else if (knownIds && !recovered.legacyFileListNotice) recovered.legacyFileListNotice = missingIds.length ? '部分當次檔案目前無法讀取，已還原可確認的檔名。' : '當次檔案識別碼已保存，檔名尚待從 Google Drive 還原。';
    recovered.legacyMetadataMissing = !mailComplete || !driveComplete || !recovered.meetingName;
    try {
      const result = await db.prepare('UPDATE meeting_dispatch_jobs SET plan_json = ?, updated_at = ? WHERE owner_id = ? AND fingerprint = ? AND plan_json = ?').bind(JSON.stringify(recovered), now(), context.userId, job.fingerprint, job.plan_json).run();
      return changes(result) ? { ...job, plan_json: JSON.stringify(recovered), updated_at: now() } : job;
    } catch { return job; }
  }
  async function handler(request, env) {
    const url = new URL(request.url), statusRoute = url.pathname === '/api/google/dispatch/status', historyRoute = url.pathname === '/api/google/history', receiptRoute = url.pathname === '/api/google/dispatch/receipt';
    if ((!statusRoute && !historyRoute && !receiptRoute && url.pathname !== '/api/google/dispatch') || ((statusRoute || historyRoute) ? request.method !== 'GET' : request.method !== 'POST')) return json({ ok: false, message: '不支援的要求。', error: { code: 'METHOD_NOT_ALLOWED', message: '不支援的要求。' } }, 405);
    let context, job, lockToken, plan, db = env.DB;
    try {
      if (!db) fail('DATABASE_UNAVAILABLE', '雲端歸檔服務尚未就緒。', 503);
      if (!statusRoute && !historyRoute) sameOrigin(request);
      context = await auth(request, env, { requiredScopes: statusRoute || historyRoute ? [] : ARCHIVE_SCOPES });
      if (clean(context.account).toLowerCase() !== ACCOUNT || !context.userId || !context.accessToken) fail('ACCOUNT_MISMATCH', '請連接 ' + ACCOUNT + ' 後再操作。', 403);
      if (historyRoute) {
        const cursor = url.searchParams.get('cursor') || '0';
        if (!/^\d{1,6}$/.test(cursor)) fail('INVALID_CURSOR', '歷史紀錄頁碼無效。');
        const rows = await db.prepare('SELECT * FROM meeting_dispatch_jobs WHERE owner_id = ? ORDER BY created_at DESC, fingerprint DESC LIMIT ? OFFSET ?').bind(context.userId, 50, Number(cursor)).all();
        const items = Array.isArray(rows.results) ? rows.results : []; let attempted = 0; const budget = { remaining: 36 }, force = url.searchParams.get('refresh') === '1';
        for (let index = 0; index < items.length && attempted < 5 && budget.remaining > 0; index++) { const previous = storedPlan(items[index]); if (previous.version !== 2 && (previous.legacyFileFilterVersion !== 3 || previous.legacyRecovered !== true || previous.legacyMetadataMissing !== false) && (force || previous.legacyContinue || previous.legacyFileFilterVersion !== 3 || !previous.legacyRecoveryAttemptedAt || now() - previous.legacyRecoveryAttemptedAt >= 300000) && items[index].status === 'sent' && context.historyReady === true) { items[index] = await recoverLegacy(items[index], context, db, budget, force); attempted++; } }
        return json({ ok: true, items: items.map(historyView), nextCursor: items.length === 50 ? String(Number(cursor) + 50) : '' });
      }
      if (receiptRoute) {
        const key = url.searchParams.get('key'); if (!/^[a-f0-9]{64}$/.test(key || '')) fail('INVALID_KEY', '寄送識別碼無效。');
        job = await getJob(db, context.userId, key);
        if (!job) fail('NOT_FOUND', '找不到這次寄送紀錄。', 404);
        const saved = storedPlan(job);
        if (job.status !== 'sent' || !job.message_id || !job.sent_at || saved.version !== 2 || !saved.receipt?.jsonId || !saved.receipt?.htmlId) fail('RECEIPT_UNAVAILABLE', '這次寄送沒有可修復的雲端紀錄，郵件不會重寄。', 409);
        lockToken = random(); const stamp = now();
        const acquired = await db.prepare('UPDATE meeting_dispatch_jobs SET lock_token = ?, lock_until = ?, updated_at = ? WHERE owner_id = ? AND fingerprint = ? AND status = \'sent\' AND (lock_until IS NULL OR lock_until <= ?)').bind(lockToken, stamp + LEASE_MS, stamp, context.userId, key, stamp).run();
        if (!changes(acquired)) return json({ ...jobView(job), receiptBusy: true, message: '寄送紀錄正在更新，郵件不會重寄。' }, 202);
        const updateReceipt = async values => { const fields = Object.entries({ updated_at: now(), ...values }); const changed = await db.prepare('UPDATE meeting_dispatch_jobs SET ' + fields.map(([name]) => name + ' = ?').join(', ') + ' WHERE owner_id = ? AND fingerprint = ? AND lock_token = ?').bind(...fields.map(([, value]) => value), context.userId, key, lockToken).run(); if (!changes(changed)) fail('JOB_LOCK_LOST', '寄送紀錄正在由另一個視窗更新。', 409); };
        try { await writeReceipts(job, saved, context.accessToken, updateReceipt); await updateReceipt({ lock_until: 0 }); }
        catch (error) { saved.receipt.status = 'issue'; saved.receipt.errorCode = error.code || 'RECEIPT_WRITE_FAILED'; await updateReceipt({ plan_json: JSON.stringify(saved), lock_until: 0 }); return json({ ...jobView(await getJob(db, context.userId, key)), receiptMessage: '郵件已寄出，雲端寄送紀錄仍待更新；郵件沒有重寄。' }); }
        return json(jobView(await getJob(db, context.userId, key)));
      }
      if (statusRoute) {
        const key = url.searchParams.get('key');
        if (!/^[a-f0-9]{64}$/.test(key || '')) fail('INVALID_KEY', '寄送識別碼無效。');
        const found = await getJob(db, context.userId, key);
        if (!found) return json({ ok: false, status: 'not_found', fingerprint: key, safeToRetry: false, error: { code: 'NOT_FOUND', message: '找不到這次寄送紀錄。' }, message: '找不到這次寄送紀錄。' }, 404);
        return json(jobView(found));
      }
      if (!/^multipart\/form-data;\s*boundary=/i.test(request.headers.get('Content-Type') || '')) fail('INVALID_REQUEST', '請使用完整的六寶與附件資料寄送。');
      const contentLength = Number(request.headers.get('Content-Length') || 0);
      if (contentLength > TOTAL_LIMIT + 1024 * 1024) fail('FILES_TOO_LARGE', '上傳資料超過大小限制。', 413);
      let received = 0;
      const limitedBody = request.body?.pipeThrough(new TransformStream({ transform(chunk, controller) { received += chunk.byteLength; if (received > TOTAL_LIMIT + 1024 * 1024) { controller.error(new AppError('FILES_TOO_LARGE', '上傳資料超過大小限制。', 413)); return; } controller.enqueue(chunk); } }));
      if (!limitedBody) fail('INVALID_REQUEST', '缺少上傳資料。');
      let form;
      try { form = await new Response(limitedBody, { headers: { 'Content-Type': request.headers.get('Content-Type') } }).formData(); }
      catch { if (received > TOTAL_LIMIT + 1024 * 1024) fail('FILES_TOO_LARGE', '上傳資料超過大小限制。', 413); fail('INVALID_REQUEST', '上傳資料不完整，請重新準備。'); }
      const manifestString = form.get('manifest');
      if (typeof manifestString !== 'string' || manifestString.length > 256 * 1024 || [...form.keys()].some(key => !['manifest','files','pdfs'].includes(key)) || form.getAll('manifest').length !== 1) fail('INVALID_MANIFEST', '寄送清單無效。');
      let manifest; try { manifest = JSON.parse(manifestString); } catch { fail('INVALID_MANIFEST', '寄送清單無法讀取。'); }
      const files = form.getAll('files');
      plan = await validateManifest(manifest, files);
      const materialBytes = plan.materials.reduce((sum, item) => sum + item.size, 0), materialEncoded = Math.ceil(materialBytes / 3) * 4;
      if (plan.recipients.bcc.length && materialEncoded + Math.ceil(materialEncoded / 76) * 2 + 8192 + (plan.materials.length + 6) * 2048 > MIME_LIMIT) { const error = new AppError('BCC_LINK_PRIVACY', '附件超過郵件上限且有密件副本，請縮小附件或調整收件方式後重試。'); error.safeToRetry = true; throw error; }
      const previousJob = await getJob(db, context.userId, plan.key);
      if (previousJob?.status === 'sent') return json({ ...jobView(previousJob), duplicate: true });
      const preparedFiles = form.getAll('pdfs');
      await validatePreparedPdfs(manifest,preparedFiles,plan,dependencies.checkPdfFonts,dependencies.allowLegacyPdf);
      lockToken = random(); const stamp = now();
      const newSaved = { version: 2, meetingName: plan.meetingName, reference: plan.reference, subject: plan.subject, to: plan.recipients.to.length ? plan.recipients.to : [ACCOUNT], cc: plan.recipients.cc, documents: [], materials: [], deliveryMode: '', receipt: { status: 'pending', pendingWritten: false } };
      await db.prepare('INSERT OR IGNORE INTO meeting_dispatch_jobs (owner_id, fingerprint, status, plan_json, files_json, lock_token, lock_until, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(context.userId, plan.key, 'archiving', JSON.stringify(newSaved), '[]', lockToken, stamp + LEASE_MS, stamp, stamp).run();
      job = await getJob(db, context.userId, plan.key);
      if (job.status === 'sent') return json({ ...jobView(job), duplicate: true });
      if (job.status === 'send_pending' || job.status === 'send_uncertain') return json({ ...jobView(job), ok: false, safeToRetry: false, message: '這次郵件已送交 Google 或結果尚待確認，為避免重複寄送，請先查看 Gmail 寄件備份。', error: { code: 'SEND_OUTCOME_UNCERTAIN', message: '請先查看 Gmail 寄件備份，系統不會自動重寄。' } }, 409);
      const acquired = await db.prepare('UPDATE meeting_dispatch_jobs SET lock_token = ?, lock_until = ?, updated_at = ? WHERE owner_id = ? AND fingerprint = ? AND status IN (\'archiving\', \'archived\', \'failed\') AND (lock_until IS NULL OR lock_until <= ? OR lock_token = ?)').bind(lockToken, stamp + LEASE_MS, stamp, context.userId, plan.key, stamp, lockToken).run();
      if (!changes(acquired)) return json({ ...jobView(job), status: 'archiving', safeToRetry: false, message: '這次歸檔寄送正在處理，請稍候。' }, 202);
      async function update(values) {
        const entries = Object.entries({ lock_until: now() + LEASE_MS, updated_at: now(), ...values });
        const result = await db.prepare('UPDATE meeting_dispatch_jobs SET ' + entries.map(([key]) => key + ' = ?').join(', ') + ' WHERE owner_id = ? AND fingerprint = ? AND lock_token = ?').bind(...entries.map(([, value]) => value), context.userId, plan.key, lockToken).run();
        if (!changes(result)) fail('JOB_LOCK_LOST', '寄送作業正在由另一個視窗處理，請重新查看狀態。', 409);
      }
      let saved = storedPlan(job);
      if (!job.folder_id || saved.version !== 2 || !saved.receipt?.jsonId) {
        saved = newSaved;
        const folderId = await meetingFolder(db, context.userId, plan, context.accessToken), ids = await generatedIds(plan.entries.length + 8, context.accessToken);
        const filePlan = [...plan.documents.map((entry, index) => ({ id: ids[index], kind: 'word', sourceIndex: index, entry, uploaded: false })), ...plan.documents.map((_, index) => ({ id: ids[index + 6], kind: 'pdf', sourceIndex: index, entry: null, uploaded: false })), ...plan.materials.map((entry, index) => ({ id: ids[index + 12], kind: 'material', sourceIndex: index + 6, entry, uploaded: false }))];
        saved.receipt.jsonId = ids[ids.length - 2]; saved.receipt.htmlId = ids[ids.length - 1];
        await update({ root_folder_id: ARCHIVE_ROOT, folder_id: folderId, folder_url: 'https://drive.google.com/drive/folders/' + folderId, files_json: JSON.stringify(filePlan), plan_json: JSON.stringify(saved), status: 'archiving', error_code: null });
        job = await getJob(db, context.userId, plan.key);
      } else {
        const folderId = await meetingFolder(db, context.userId, plan, context.accessToken);
        if (job.root_folder_id !== ARCHIVE_ROOT || folderId !== job.folder_id) fail('ARCHIVE_CONFLICT', '本次會議歸檔位置與指定資料夾不符，尚未寄出。', 409);
      }
      let filePlan; try { filePlan = JSON.parse(job.files_json); } catch { fail('ARCHIVE_CONFLICT', '歸檔進度無法讀取，尚未寄出。', 409); }
      if (!Array.isArray(filePlan) || filePlan.length !== plan.entries.length + 6 || new Set(filePlan.map(item => item.id)).size !== filePlan.length || filePlan.some((item, index) => !/^[A-Za-z0-9_-]{8,200}$/.test(item.id) || item.kind !== (index < 6 ? 'word' : index < 12 ? 'pdf' : 'material') || item.sourceIndex !== (index < 6 ? index : index < 12 ? index - 6 : index - 6) || (item.kind !== 'pdf' && item.entry?.sha256 !== plan.entries[item.sourceIndex]?.sha256))) fail('ARCHIVE_CONFLICT', '歸檔進度與本次內容不符，尚未寄出。', 409);
      const allIds = [...filePlan.map(item => item.id), saved.receipt?.jsonId, saved.receipt?.htmlId];
      if (new Set(allIds).size !== allIds.length || allIds.some(id => !/^[A-Za-z0-9_-]{8,200}$/.test(id || ''))) fail('ARCHIVE_CONFLICT', '寄送紀錄識別碼與文件重複，尚未寄出。', 409);
      for (let index = 0; index < filePlan.length; index++) {
        await update({ status: 'archiving' });
        const item = filePlan[index];
        if (item.kind === 'pdf') {
          const source = plan.documents[item.sourceIndex];
          let pdf = await archivedPdf(item.id, source, job.folder_id, plan, context.accessToken);
          if (!pdf) {
            const converted = plan.preparedPdfs ? { blob: plan.preparedPdfs[item.sourceIndex].blob } : await convertPdf({ blob: files[item.sourceIndex], name: source.name, token: context.accessToken, signal: AbortSignal.timeout(120000) });
            if (!(converted?.blob instanceof Blob) || converted.blob.size > FILE_LIMIT) fail('PDF_CONVERSION_FAILED', '六寶 PDF 轉換未完成，尚未寄出。', 502);
            const bytes = new Uint8Array(await converted.blob.arrayBuffer());
            if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') fail('PDF_CONVERSION_FAILED', 'PDF 內容驗證失敗，尚未寄出。', 502);
            const name = source.name.replace(/\.docx$/i, '.pdf');
            pdf = { entry: { name, path: '六寶PDF/' + name, type: PDF, size: converted.blob.size, sha256: await sha256(bytes), sourceSha256: source.sha256 }, file: new File([converted.blob], name, { type: PDF }) };
            item.entry = pdf.entry;
            await update({ files_json: JSON.stringify(filePlan) });
            await upload(pdf.entry, pdf.file, item.id, job.folder_id, plan, context.accessToken);
          }
          item.entry = pdf.entry;
        } else await upload(item.entry, files[item.sourceIndex], item.id, job.folder_id, plan, context.accessToken);
        filePlan[index].uploaded = true;
        await update({ files_json: JSON.stringify(filePlan) });
      }
      const fileView = item => ({ name: item.entry.name, type: item.entry.type, size: item.entry.size, sha256: item.entry.sha256, format: item.kind === 'pdf' ? 'PDF' : item.kind === 'word' ? 'Word' : '', driveFileId: item.id, url: 'https://drive.google.com/file/d/' + item.id + '/view' });
      if (plan.preparedPdfs) saved.pdfFontPolicy = PDF_FONT_POLICY;
      saved.documents = filePlan.filter(item => item.kind !== 'material').map(fileView); saved.materials = filePlan.filter(item => item.kind === 'material').map(fileView);
      const emailEntries = [...filePlan.filter(item => item.kind === 'pdf').map(item => item.entry), ...plan.materials], emailBytes = emailEntries.reduce((sum, item) => sum + item.size, 0), encodedBytes = Math.ceil(emailBytes / 3) * 4;
      const needsCloudLink = encodedBytes + Math.ceil(encodedBytes / 76) * 2 + 8192 + emailEntries.length * 2048 > MIME_LIMIT;
      saved.deliveryMode = needsCloudLink ? 'drive_link' : 'attachments';
      if (needsCloudLink && plan.recipients.bcc.length) { const error = new AppError('BCC_LINK_PRIVACY', '附件超過郵件上限且有密件副本，請縮小附件或調整收件方式後重試。'); error.safeToRetry = true; throw error; }
      await update({ status: 'archived', error_code: null, plan_json: JSON.stringify(saved) });
      job = await getJob(db, context.userId, plan.key);
      await writeReceipts(job, saved, context.accessToken, update);
      if (needsCloudLink) {
        // Folder permissions propagate to every archived document. Never make a
        // public or domain grant; suppress Drive's separate notification email.
        const readers = new Set(); let pageToken = '', pageCount = 0;
        do {
          if (++pageCount > 20) fail('ARCHIVE_CONFLICT', '資料夾授權清單異常，尚未寄出。', 409);
          const permissionUrl = DRIVE + '/files/' + encodeURIComponent(job.folder_id) + '/permissions?pageSize=100&fields=nextPageToken,permissions(type,role,emailAddress)' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
          const existing = await (await api(permissionUrl, context.accessToken)).json();
          if (!Array.isArray(existing.permissions)) fail('INVALID_PERMISSIONS', '無法確認雲端閱讀權限，尚未寄出。', 502);
          for (const permission of existing.permissions) if (permission.type === 'user' && ['reader', 'commenter', 'writer', 'owner', 'organizer', 'fileOrganizer'].includes(permission.role)) { const address = email(permission.emailAddress); if (address) readers.add(address); }
          pageToken = clean(existing.nextPageToken);
        } while (pageToken);
        const recipients = [...plan.recipients.to, ...plan.recipients.cc, ...plan.recipients.bcc];
        for (const address of recipients) {
          if (address === ACCOUNT || readers.has(address)) continue;
          await update({ status: 'archived' });
          await api(DRIVE + '/files/' + encodeURIComponent(job.folder_id) + '/permissions?sendNotificationEmail=false&fields=id', context.accessToken, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'user', role: 'reader', emailAddress: address }) });
        }
      }
      const emailFiles = [];
      if (!needsCloudLink) {
        for (const item of filePlan.filter(item => item.kind === 'pdf')) { const pdf = await archivedPdf(item.id, plan.documents[item.sourceIndex], job.folder_id, plan, context.accessToken); if (!pdf) fail('PDF_ARCHIVE_MISSING', '已歸檔 PDF 遺失，尚未寄出。', 409); emailFiles.push(pdf.file); }
        emailFiles.push(...files.slice(6));
      }
      const mime = await makeMime({ ...plan, entries: emailEntries }, emailFiles, { folderUrl: needsCloudLink ? job.folder_url : '', now: now() });
      // This durable claim precedes the only non-idempotent external operation.
      // Never retry a lost/5xx Gmail response: Gmail has no send idempotency key.
      await update({ status: 'send_pending', error_code: null });
      let sent;
      try {
        const response = await api('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media', context.accessToken, { method: 'POST', headers: { 'Content-Type': 'message/rfc822', 'Content-Length': String(mime.size) }, body: mime.body });
        try { sent = await response.json(); } catch { throw new AppError('SEND_OUTCOME_UNCERTAIN', 'Google 寄送結果尚待確認。', 502); }
        if (!sent?.id || typeof sent.id !== 'string') throw new AppError('SEND_OUTCOME_UNCERTAIN', 'Google 寄送結果尚待確認。', 502);
      } catch (error) {
        const definiteRejection = [400, 401, 403, 404, 429].includes(error.googleStatus);
        await update({ status: definiteRejection ? 'failed' : 'send_uncertain', error_code: definiteRejection ? 'GMAIL_REJECTED' : 'SEND_OUTCOME_UNCERTAIN', lock_until: 0 });
        error.dispatchStatus = definiteRejection ? 'failed' : 'send_uncertain'; error.safeToRetry = definiteRejection;
        throw error;
      }
      await update({ status: 'sent', message_id: sent.id, sent_at: now(), error_code: null });
      job = await getJob(db, context.userId, plan.key);
      try { await writeReceipts(job, saved, context.accessToken, update); }
      catch (error) { saved.receipt.status = 'issue'; saved.receipt.errorCode = error.code || 'RECEIPT_WRITE_FAILED'; saved.receipt.updatedAt = now(); await update({ plan_json: JSON.stringify(saved) }); }
      await update({ lock_until: 0 });
      return json({ ...jobView(await getJob(db, context.userId, plan.key)), duplicate: false });
    } catch (error) {
      if (error?.googleStatus === 401 && context?.userId && typeof context.connection?.access_token_ciphertext === 'string' && context.connection.access_token_ciphertext && db) {
        // A response from an older access token must not invalidate a newer
        // consent or refresh saved while this archive/send request was running.
        try { await db.prepare('UPDATE google_connections SET status = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = ? AND access_token_ciphertext = ?').bind('reauthorize', now(), 'school', context.userId, 'connected', context.connection.access_token_ciphertext).run(); } catch { /* No credential details enter the response. */ }
      }
      if (context?.userId && plan?.key && lockToken && db) {
        try {
          const current = await getJob(db, context.userId, plan.key);
          if (current?.lock_token === lockToken && !['sent', 'send_pending', 'send_uncertain'].includes(current.status)) await db.prepare('UPDATE meeting_dispatch_jobs SET status = ?, error_code = ?, lock_until = ?, updated_at = ? WHERE owner_id = ? AND fingerprint = ? AND lock_token = ?').bind('failed', error.code || 'DISPATCH_FAILED', 0, now(), context.userId, plan.key, lockToken).run();
          job = await getJob(db, context.userId, plan.key);
        } catch { /* A lost database write never authorizes an automatic resend. */ }
      }
      const response = errorResponse(error); let safe;
      try { safe = await response.json(); } catch { safe = { ok: false, message: '歸檔與寄送未完成，請查看狀態。', error: { code: 'DISPATCH_FAILED', message: '歸檔與寄送未完成，請查看狀態。' } }; }
      const view = job ? jobView(job) : {};
      const safeError = typeof safe.error === 'string' ? { code: safe.error, message: safe.message } : safe.error;
      return json({ ...safe, ...view, ok: false, error: safeError, ...(plan ? { fingerprint: plan.key } : {}), ...(error.safeToRetry === true && !job ? { status: 'failed' } : {}), safeToRetry: job ? ['failed', 'archived'].includes(job.status) : error.safeToRetry === true }, response.status);
    }
  }
  return handler;
}

export const handleGoogleDispatch = createGoogleDispatcher();
export const dispatchInternals = Object.freeze({ validateManifest, makeMime, stable, sha256, email, jobView, FILE_LIMIT, TOTAL_LIMIT, MIME_LIMIT });
