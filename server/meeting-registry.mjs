import { AppError, errorResponse, ensureSameOrigin, requireGoogleConnection, GOOGLE_REGISTRY_SCOPES } from './google-auth.mjs';

const DRIVE = 'https://www.googleapis.com/drive/v3';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const NATIVE = 'application/vnd.google-apps.spreadsheet';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ARCHIVE_ROOT = '1hDR3srjnlMMPnJTB3h2e3oUp83EN1x8t';
const SOURCE_DEFAULT = '15vfXAyotbW8VKlixfvPlhDFS-nzMTsP2';
const LOCK_MS = 5 * 60 * 1000;
const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
const READ_PAGE_BUDGET = 100;
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const json = value => Response.json(value, { headers });
const fail = (code, message, status = 400) => { throw new AppError(code, message, status); };
const cell = value => value === undefined || value === null ? '' : String(value).trim();
const normalize = value => cell(value).normalize('NFKC').replace(/[\s_\-（）()：:]/g, '').toLowerCase();
const idValid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{10,160}$/.test(value);
const quoteTab = title => "'" + title.replace(/'/g, "''") + "'";
const sheetUrl = id => 'https://docs.google.com/spreadsheets/d/' + id + '/edit';
function columnName(index) { let value = index + 1, result = ''; while (value) { value--; result = String.fromCharCode(65 + value % 26) + result; value = Math.floor(value / 26); } return result; }
function issueNumber(reference, date, timestamp) {
  const found = /^(?:民國\s*)?(\d{2,4})\s*[年./-]/.exec(cell(date));
  const entered = found ? Number(found[1]) : 0;
  const year = entered >= 1912 ? entered - 1911 : entered > 0 && entered < 1000 ? entered : Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'Asia/Taipei' }).format(new Date(timestamp))) - 1911;
  return '北科大學自(' + year + ')議字第 ' + reference + ' 號';
}

export function parseRegistrySource(value = SOURCE_DEFAULT) {
  if (idValid(value)) return value;
  let url;
  try { url = new URL(value); } catch { fail('REGISTRY_SOURCE_INVALID', '請輸入 Google 試算表的連結或檔案 ID。'); }
  const match = url.protocol === 'https:' && url.hostname === 'docs.google.com' && !url.username && !url.password && !url.port && /^\/spreadsheets\/d\/([A-Za-z0-9_-]{10,160})(?:\/|$)/.exec(url.pathname);
  if (!match) fail('REGISTRY_SOURCE_INVALID', '字號登記只接受 Google 試算表連結。');
  return match[1];
}

const aliases = {
  reference: ['字號', '會議字號', '會議編號', 'reference'],
  meetingName: ['會議名稱', '會議', 'meetingName'], date: ['會議日期', '日期', 'date'], time: ['會議時間', '時間', 'time'],
  chair: ['會議主席', '主席', 'chair'], convener: ['召集人', '招集人', 'convener'], recorder: ['會議紀錄', '會議記錄', '紀錄', '記錄', '紀錄人', '記錄人', 'recorder'],
  proposalAuthor: ['提案人', 'proposalAuthor'], committee: ['委員會名稱', '委員會', '單位', 'committee'], reason: ['會議事由', '事由', 'reason'],
  registrationId: ['登記識別碼', '登記id', 'registrationId'], registeredAt: ['登記時間', 'registeredAt'],
};

export function registryHeader(rows) {
  for (let rowIndex = 0; rowIndex < Math.min(rows.length, 30); rowIndex++) {
    const map = {};
    for (const [field, values] of Object.entries(aliases)) {
      const candidates = values.map(normalize);
      const index = rows[rowIndex].findIndex(value => candidates.includes(normalize(value)));
      if (index >= 0) map[field] = index;
    }
    if (map.reference !== undefined && map.meetingName !== undefined) return { rowIndex, map, width: rows[rowIndex].length };
  }
  return null;
}

function numberParts(reference) {
  const value = cell(reference).normalize('NFKC');
  const match = /^([A-Za-z][A-Za-z-]*\d{2}[A-Za-z]?)(\d{3,})$/.exec(value) || /^(.*\D)(\d{3,})$/.exec(value);
  return match ? { prefix: match[1], number: Number(match[2]), width: match[2].length } : null;
}

// A preprinted number alone does not consume it. Any other content, including a
// formula or note, consumes the row; populated meetings are never replaced.
export function selectRegistryCandidate(rows, header, reserved = []) {
  const referenceColumn = header.map.reference, list = [];
  for (let index = header.rowIndex + 1; index < rows.length; index++) {
    const reference = cell(rows[index][referenceColumn]);
    const parts = numberParts(reference);
    if (parts) list.push({ reference, ...parts, rowIndex: index, used: rows[index].some((value, column) => column !== referenceColumn && cell(value)) });
  }
  if (!list.length) fail('REGISTRY_NUMBER_PATTERN', '找不到既有字號規則，請先在試算表填入至少一筆字號，例如 SC-210001。', 409);
  const groups = new Map();
  for (const item of list) { const key = item.prefix + ':' + item.width; groups.set(key, (groups.get(key) || 0) + 1); }
  const group = [...groups].sort((a, b) => b[1] - a[1])[0][0];
  const relevant = list.filter(item => item.prefix + ':' + item.width === group);
  const byReference = new Map();
  for (const item of relevant) {
    if (byReference.has(item.reference)) fail('REGISTRY_DUPLICATE_NUMBER', '字號工作表中有重複字號，請先修正後再登記。', 409);
    byReference.set(item.reference, item);
  }
  const { prefix, width } = relevant[0];
  const used = new Set([...relevant.filter(item => item.used).map(item => item.number), ...reserved.map(numberParts).filter(item => item && item.prefix === prefix && item.width === width).map(item => item.number)]);
  let number = 1;
  while (used.has(number)) number++;
  if (String(number).length > width) fail('REGISTRY_NUMBER_EXHAUSTED', '目前字號序列已用盡，請在試算表建立新的字號序列。', 409);
  const reference = prefix + String(number).padStart(width, '0'), existing = byReference.get(reference);
  return { reference, issueNumber: '議 ' + reference + ' 號', rowIndex: existing?.rowIndex ?? null, referenceColumn, width: Math.max(header.width, ...rows.map(row => row.length)) };
}

function payload(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('REGISTRY_REQUEST_INVALID', '會議登記資料格式無效。');
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey || '')) fail('REGISTRY_REQUEST_INVALID', '請重新開啟登記操作以取得有效識別碼。');
  const value = {};
  for (const field of ['meetingName', 'date', 'time', 'chair', 'convener', 'recorder', 'committee', 'reason', 'proposalAuthor']) {
    if (input[field] !== undefined && typeof input[field] !== 'string') fail('REGISTRY_REQUEST_INVALID', '會議欄位必須是文字。');
    value[field] = cell(input[field]);
    if (value[field].length > (field === 'reason' ? 4000 : 500) || /[\u0000\u000b\u000c]/.test(value[field])) fail('REGISTRY_REQUEST_INVALID', '會議欄位內容過長或包含無效字元。');
  }
  if (!value.meetingName) fail('REGISTRY_MEETING_REQUIRED', '請先填寫會議名稱，再取得字號。');
  if (input.sheetId !== undefined && input.sheetId !== '' && (!Number.isInteger(Number(input.sheetId)) || Number(input.sheetId) < 0)) fail('REGISTRY_SHEET_INVALID', '工作表選擇無效。');
  return { sourceId: parseRegistrySource(input.source || SOURCE_DEFAULT), idempotencyKey: input.idempotencyKey, sheetId: input.sheetId === '' || input.sheetId === undefined ? null : Number(input.sheetId), fields: value };
}

export function createMeetingRegistry({ fetch: fetchGoogle = (...args) => fetch(...args), requireConnection = requireGoogleConnection, now = () => Date.now() } = {}) {
  async function google(context, url, options = {}, { nullable = false } = {}) {
    let response;
    try { response = await fetchGoogle(url, { ...options, headers: { ...options.headers, authorization: 'Bearer ' + context.accessToken }, redirect: 'manual', signal: AbortSignal.timeout(25000) }); }
    catch { fail('REGISTRY_GOOGLE_UNAVAILABLE', 'Google 連線中斷；請重新檢查登記結果，勿手動重複建立相同字號。', 502); }
    if (nullable && response.status === 404) return null;
    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* No private provider response is returned. */ }
      const error = new AppError(response.status === 403 ? 'REGISTRY_PERMISSION_REQUIRED' : 'REGISTRY_GOOGLE_REJECTED', response.status === 403 ? '學校帳號沒有這份試算表的編輯權限，或尚未啟用 Google Sheets API；請確認分享權限、啟用 API 並重新授權。' : 'Google 未接受字號登記操作，請稍後重試或檢查來源連結。', response.status === 403 ? 403 : 502);
      error.providerRejected = [400, 401, 403, 404, 429].includes(response.status);
      throw error;
    }
    return response;
  }
  async function googleJson(context, url, options, settings) { const result = await google(context, url, options, settings); if (!result) return null; try { return await result.json(); } catch { fail('REGISTRY_GOOGLE_INVALID', 'Google 未回傳可確認的結果，請重新檢查登記狀態。', 502); } }
  async function mapping(db, owner, id) { return db.prepare('SELECT * FROM meeting_registry_sources WHERE owner_id = ? AND (source_id = ? OR spreadsheet_id = ?)').bind(owner, id, id).first(); }
  async function metadata(context, id) { return googleJson(context, DRIVE + '/files/' + id + '?fields=id,name,mimeType,capabilities(canEdit),trashed&supportsAllDrives=true'); }
  async function acquire(db, owner, source) {
    const token = crypto.randomUUID();
    const result = await db.prepare('INSERT INTO meeting_registry_locks (owner_id, source_id, lock_token, lock_until) VALUES (?, ?, ?, ?) ON CONFLICT(owner_id, source_id) DO UPDATE SET lock_token = excluded.lock_token, lock_until = excluded.lock_until WHERE meeting_registry_locks.lock_until <= ? RETURNING lock_token').bind(owner, source, token, now() + LOCK_MS, now()).first();
    if (!result || result.lock_token !== token) fail('REGISTRY_BUSY', '另一筆字號正在登記，請稍後再試。', 409);
    return token;
  }
  async function release(db, owner, source, token) { await db.prepare('DELETE FROM meeting_registry_locks WHERE owner_id = ? AND source_id = ? AND lock_token = ?').bind(owner, source, token).run(); }
  async function renew(db, owner, source, token) {
    const renewed = await db.prepare('UPDATE meeting_registry_locks SET lock_until = ? WHERE owner_id = ? AND source_id = ? AND lock_token = ? AND lock_until > ? RETURNING lock_token').bind(now() + LOCK_MS, owner, source, token, now()).first();
    if (renewed?.lock_token !== token) fail('REGISTRY_LEASE_EXPIRED', '字號資料較多，這次登記鎖定已逾時；請重新操作，尚未寫入新的字號。', 409);
  }
  async function reservedNumbers(db, owner, source) { return (await db.prepare('SELECT reference FROM meeting_number_reservations WHERE owner_id = ? AND source_id = ?').bind(owner, source).all()).results.map(row => row.reference); }

  async function findImported(context, sourceId) {
    const owner = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(context.userId))), n => n.toString(16).padStart(2, '0')).join('');
    const url = new URL(DRIVE + '/files');
    url.search = new URLSearchParams({ q: "'" + ARCHIVE_ROOT + "' in parents and trashed = false and mimeType = '" + NATIVE + "' and appProperties has { key='meetingRegistrySource' and value='" + sourceId + "' } and appProperties has { key='meetingRegistryOwner' and value='" + owner + "' }", fields: 'files(id,name,mimeType),nextPageToken', pageSize: '10', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' }).toString();
    const result = await googleJson(context, url.href);
    if (result.files?.length > 1) fail('REGISTRY_CONVERSION_AMBIGUOUS', '發現多份字號轉換檔，請指定要使用的 Google 試算表連結。', 409);
    return { found: result.files?.[0], owner };
  }

  async function nativeSource(context, env, sourceId, { allowConversion = false } = {}) {
    const saved = await mapping(env.DB, context.userId, sourceId);
    const canonicalSource = saved?.source_id || sourceId;
    if (saved?.spreadsheet_id) {
      const file = await metadata(context, saved.spreadsheet_id);
      if (file.trashed || file.mimeType !== NATIVE) fail('REGISTRY_SOURCE_UNAVAILABLE', '已登記的字號試算表已移除或格式變更，請重新指定來源。', 409);
      return { sourceId: canonicalSource, spreadsheetId: saved.spreadsheet_id, converted: saved.spreadsheet_id !== canonicalSource, file };
    }
    const file = await metadata(context, canonicalSource);
    if (file.trashed) fail('REGISTRY_SOURCE_UNAVAILABLE', '字號來源已在垃圾桶，請先還原。', 409);
    if (file.mimeType === NATIVE) return { sourceId: canonicalSource, spreadsheetId: canonicalSource, converted: false, file };
    if (![XLSX, 'application/vnd.ms-excel'].includes(file.mimeType)) fail('REGISTRY_SOURCE_FORMAT', '字號來源必須是 Google 試算表或 Excel 檔。');
    if (!allowConversion) return { sourceId: canonicalSource, spreadsheetId: null, converted: false, requiresConversion: true, file };
    const imported = await findImported(context, canonicalSource);
    let destination = imported.found;
    if (!destination) {
      if (saved && !saved.spreadsheet_id) fail('REGISTRY_CONVERSION_UNCERTAIN', '上次轉換結果尚無法確認。請稍後再查詢；若仍無法確認，請在雲端資料夾找出轉換後的 Google 試算表並填入其連結。', 409);
      const root = await metadata(context, ARCHIVE_ROOT);
      if (root.trashed || root.mimeType !== 'application/vnd.google-apps.folder' || root.capabilities?.canEdit === false) fail('REGISTRY_ARCHIVE_PERMISSION', '學校帳號無法在指定歸檔資料夾建立試算表，請確認資料夾編輯權限。', 403);
      const raw = await google(context, DRIVE + '/files/' + canonicalSource + '?alt=media&supportsAllDrives=true');
      const announced = Number(raw.headers.get('content-length'));
      if (announced > MAX_IMPORT_BYTES) { await raw.body?.cancel(); fail('REGISTRY_IMPORT_TOO_LARGE', '字號 Excel 檔較大，請先在 Google Drive 另存為 Google 試算表，再填入新連結。', 413); }
      const reader = raw.body.getReader(), chunks = []; let size = 0;
      try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > MAX_IMPORT_BYTES) { await reader.cancel(); fail('REGISTRY_IMPORT_TOO_LARGE', '字號 Excel 檔較大，請先在 Google Drive 另存為 Google 試算表，再填入新連結。', 413); } chunks.push(value); } } finally { reader.releaseLock(); }
      const title = cell(file.name).replace(/\.(xlsx?|xlsm)$/i, '') + '（線上字號登記）';
      const boundary = 'meeting_registry_' + crypto.randomUUID().replace(/-/g, '');
      const properties = { name: title, mimeType: NATIVE, parents: [ARCHIVE_ROOT], appProperties: { meetingRegistrySource: canonicalSource, meetingRegistryOwner: imported.owner } };
      const body = new Blob(['--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n', JSON.stringify(properties), '\r\n--' + boundary + '\r\nContent-Type: ' + file.mimeType + '\r\n\r\n', ...chunks, '\r\n--' + boundary + '--\r\n']);
      // Persist intent before the external create. An ambiguous response never
      // starts another copy; later attempts reconcile by appProperties.
      await env.DB.prepare('INSERT INTO meeting_registry_sources (owner_id, source_id, spreadsheet_id, created_at) VALUES (?, ?, ?, ?)').bind(context.userId, canonicalSource, '', now()).run();
      try { destination = await googleJson(context, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType&supportsAllDrives=true', { method: 'POST', headers: { 'content-type': 'multipart/related; boundary=' + boundary }, body }); }
      catch (error) {
        if (error.providerRejected) await env.DB.prepare('DELETE FROM meeting_registry_sources WHERE owner_id = ? AND source_id = ? AND spreadsheet_id = ?').bind(context.userId, canonicalSource, '').run();
        throw error;
      }
      if (!idValid(destination.id) || destination.mimeType !== NATIVE) fail('REGISTRY_CONVERSION_UNCERTAIN', 'Google 尚未確認轉換後的試算表，請稍後再檢查。', 502);
    }
    await env.DB.prepare('INSERT INTO meeting_registry_sources (owner_id, source_id, spreadsheet_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(owner_id, source_id) DO UPDATE SET spreadsheet_id = excluded.spreadsheet_id').bind(context.userId, canonicalSource, destination.id, now()).run();
    const verified = await metadata(context, destination.id);
    if (verified.mimeType !== NATIVE) fail('REGISTRY_SOURCE_FORMAT', '轉換檔案尚未成為 Google 試算表，請稍後重試。', 409);
    return { sourceId: canonicalSource, spreadsheetId: destination.id, converted: true, file: verified };
  }

  async function inspect(context, source, selectedSheetId) {
    const data = await googleJson(context, SHEETS + '/' + source.spreadsheetId + '?fields=spreadsheetId,spreadsheetUrl,sheets(properties(sheetId,title,hidden,gridProperties(rowCount,columnCount)))');
    const tabs = (data.sheets || []).filter(sheet => !sheet.properties?.hidden).map(sheet => sheet.properties);
    if (!tabs.length) fail('REGISTRY_NO_SHEETS', '字號來源沒有可使用的工作表。', 409);
    const candidates = selectedSheetId === null || selectedSheetId === undefined ? tabs : tabs.filter(tab => tab.sheetId === Number(selectedSheetId));
    if (!candidates.length) fail('REGISTRY_SHEET_INVALID', '選擇的工作表不存在，請重新選擇。', 409);
    let readPages = 0;
    const readPage = url => {
      if (++readPages > READ_PAGE_BUDGET) fail('REGISTRY_READ_BUDGET', '字號工作表的空白列或分頁過多，請刪除多餘空白列，或選擇正確的登記分頁後再試。尚未寫入字號。', 409);
      return googleJson(context, url);
    };
    for (const tab of candidates) {
      if ((tab.gridProperties.columnCount || 40) > 80) fail('REGISTRY_SHEET_TOO_WIDE', '這份字號工作表超過 80 欄。請改用只包含字號登記欄位的工作表，避免覆寫其他資料。', 409);
      const range = quoteTab(tab.title) + '!A1:' + columnName(Math.min(tab.gridProperties.columnCount || 40, 80) - 1) + '30';
      const head = await readPage(SHEETS + '/' + source.spreadsheetId + '/values/' + encodeURIComponent(range) + '?valueRenderOption=FORMULA');
      const header = registryHeader(head.values || []);
      if (!header) continue;
      const rows = head.values || [], columns = Math.min(tab.gridProperties.columnCount || 40, 80), rowCount = tab.gridProperties.rowCount || 1000;
      if (readPages + Math.ceil(Math.max(0, rowCount - 30) / 500) > READ_PAGE_BUDGET) fail('REGISTRY_READ_BUDGET', '字號工作表的空白列過多，請刪除多餘空白列，或選擇正確的登記分頁後再試。尚未寫入字號。', 409);
      if (header.map.reference >= columns || header.map.meetingName >= columns) fail('REGISTRY_HEADER_TOO_WIDE', '字號與會議名稱欄位超出可辨識範圍，請將主要欄位放在前 80 欄。', 409);
      for (let first = 31; first <= rowCount; first += 500) {
        const last = Math.min(first + 499, rowCount), region = quoteTab(tab.title) + '!A' + first + ':' + columnName(columns - 1) + last;
        const page = await readPage(SHEETS + '/' + source.spreadsheetId + '/values/' + encodeURIComponent(region) + '?valueRenderOption=FORMULA');
        while (rows.length < first - 1) rows.push([]);
        rows.push(...(page.values || []));
      }
      return { tabs: tabs.map(({ sheetId, title }) => ({ sheetId, title })), tab, header, rows };
    }
    fail('REGISTRY_HEADERS_MISSING', '找不到「字號」及「會議名稱」欄位，請選擇正確工作表或補上表頭。', 409);
  }

  function view(source, inspection, candidate) { return { sourceId: source.sourceId, spreadsheetId: source.spreadsheetId, spreadsheetUrl: sheetUrl(source.spreadsheetId), converted: source.converted, requiresConversion: false, tabs: inspection.tabs, sheetId: inspection.tab.sheetId, sheetTitle: inspection.tab.title, candidate: candidate && { reference: candidate.reference, issueNumber: candidate.issueNumber } }; }
  async function preview(request, env) {
    const context = await requireConnection(request, env, { requiredScopes: GOOGLE_REGISTRY_SCOPES });
    const url = new URL(request.url), sourceId = parseRegistrySource(url.searchParams.get('source') || SOURCE_DEFAULT), selected = url.searchParams.get('sheetId');
    if (selected !== null && !/^\d{1,10}$/.test(selected)) fail('REGISTRY_SHEET_INVALID', '工作表選擇無效。');
    const source = await nativeSource(context, env, sourceId);
    if (source.requiresConversion) return json({ sourceId: source.sourceId, spreadsheetId: null, spreadsheetUrl: sheetUrl(source.sourceId), requiresConversion: true, converted: false, candidate: null, tabs: [], message: '來源為 Excel。按「取得字號並登記」後，會在指定歸檔資料夾建立 Google 試算表副本，保留原 Excel，並持續使用這份副本。' });
    const inspection = await inspect(context, source, selected === null ? null : Number(selected));
    const reserved = await reservedNumbers(env.DB, context.userId, source.sourceId);
    return json(view(source, inspection, selectRegistryCandidate(inspection.rows, inspection.header, reserved)));
  }

  async function register(request, env) {
    ensureSameOrigin(request);
    const context = await requireConnection(request, env, { requiredScopes: GOOGLE_REGISTRY_SCOPES });
    if (!/application\/json/i.test(request.headers.get('content-type') || '')) fail('REGISTRY_REQUEST_INVALID', '字號登記必須使用 JSON 格式。', 415);
    if (Number(request.headers.get('content-length')) > 16000) fail('REGISTRY_REQUEST_INVALID', '登記資料過大。', 413);
    const body = await request.text(); if (body.length > 16000) fail('REGISTRY_REQUEST_INVALID', '登記資料過大。', 413);
    let input; try { input = JSON.parse(body); } catch { fail('REGISTRY_REQUEST_INVALID', '登記資料不是有效 JSON。'); }
    const registration = payload(input), db = env.DB;
    const saved = await mapping(db, context.userId, registration.sourceId), sourceId = saved?.source_id || registration.sourceId;
    const token = await acquire(db, context.userId, sourceId);
    try {
      let reservation = await db.prepare('SELECT * FROM meeting_number_reservations WHERE owner_id = ? AND source_id = ? AND idempotency_key = ?').bind(context.userId, sourceId, registration.idempotencyKey).first();
      const serialized = JSON.stringify({ fields: registration.fields, sheetId: registration.sheetId });
      if (reservation && reservation.request_json !== serialized) fail('REGISTRY_IDEMPOTENCY_CONFLICT', '這次登記識別碼已用於不同內容；請先確認原登記，若為新會議請清除目前範本再登記。', 409);
      if (reservation?.status === 'registered') return json({ ...JSON.parse(reservation.row_json), duplicate: true });
      const source = await nativeSource(context, env, sourceId, { allowConversion: true });
      if (source.file.capabilities?.canEdit === false) fail('REGISTRY_PERMISSION_REQUIRED', '學校帳號沒有這份試算表的編輯權限。', 403);
      const inspection = await inspect(context, source, registration.sheetId);
      await renew(db, context.userId, sourceId, token);
      if (reservation) {
        const rows = inspection.rows.filter(row => cell(row[inspection.header.map.reference]) === reservation.reference);
        const same = rows.length === 1 && Object.entries(registration.fields).filter(([field, value]) => value && inspection.header.map[field] !== undefined).every(([field, value]) => cell(rows[0][inspection.header.map[field]]) === value);
        if (same && cell(rows[0][inspection.header.map.meetingName]) === registration.fields.meetingName) {
          const recovered = { ...view(source, inspection, null), registered: true, reference: reservation.reference, issueNumber: issueNumber(reservation.reference, registration.fields.date, reservation.created_at), rowRange: quoteTab(inspection.tab.title) + '!A' + (inspection.rows.indexOf(rows[0]) + 1) + ':' + columnName(Math.max(inspection.header.width - 1, 0)) + (inspection.rows.indexOf(rows[0]) + 1), registeredAt: new Date(reservation.created_at).toISOString(), duplicate: true };
          await db.prepare('UPDATE meeting_number_reservations SET status = ?, row_json = ?, updated_at = ? WHERE owner_id = ? AND source_id = ? AND idempotency_key = ?').bind('registered', JSON.stringify(recovered), now(), context.userId, sourceId, registration.idempotencyKey).run();
          return json(recovered);
        }
        fail('REGISTRY_WRITE_UNCERTAIN', '已有字號保留，但試算表寫入結果尚無法確認。請先開啟字號表核對，勿用另一個識別碼重複申請。', 409);
      }
      const candidate = selectRegistryCandidate(inspection.rows, inspection.header, await reservedNumbers(db, context.userId, sourceId));
      const timestamp = now();
      await db.prepare('INSERT INTO meeting_number_reservations (owner_id, source_id, idempotency_key, request_json, reference, status, row_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(context.userId, sourceId, registration.idempotencyKey, serialized, candidate.reference, 'reserved', null, timestamp, timestamp).run();
      const row = Array(candidate.width).fill(''); row[candidate.referenceColumn] = candidate.reference;
      for (const [field, value] of Object.entries({ ...registration.fields, registrationId: registration.idempotencyKey, registeredAt: new Date(timestamp).toISOString() })) if (inspection.header.map[field] !== undefined) row[inspection.header.map[field]] = value;
      const common = SHEETS + '/' + source.spreadsheetId + '/values/';
      let writeUrl, method, range;
      if (candidate.rowIndex !== null) {
        range = quoteTab(inspection.tab.title) + '!A' + (candidate.rowIndex + 1) + ':' + columnName(candidate.width - 1) + (candidate.rowIndex + 1);
        const live = await googleJson(context, common + encodeURIComponent(range) + '?valueRenderOption=FORMULA');
        const existing = live.values?.[0] || [];
        if (cell(existing[candidate.referenceColumn]) !== candidate.reference || existing.some((value, column) => column !== candidate.referenceColumn && cell(value))) {
          await db.prepare('DELETE FROM meeting_number_reservations WHERE owner_id = ? AND source_id = ? AND idempotency_key = ? AND status = ?').bind(context.userId, sourceId, registration.idempotencyKey, 'reserved').run();
          fail('REGISTRY_ROW_CHANGED', '預留字號已被其他人填寫，請重新查詢並再次登記。', 409);
        }
        writeUrl = common + encodeURIComponent(range) + '?valueInputOption=RAW'; method = 'PUT';
      } else {
        range = quoteTab(inspection.tab.title) + '!A' + (inspection.header.rowIndex + 1) + ':' + columnName(candidate.width - 1);
        writeUrl = common + encodeURIComponent(range) + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS'; method = 'POST';
      }
      await db.prepare('UPDATE meeting_number_reservations SET status = ?, updated_at = ? WHERE owner_id = ? AND source_id = ? AND idempotency_key = ?').bind('writing', now(), context.userId, sourceId, registration.idempotencyKey).run();
      await renew(db, context.userId, sourceId, token);
      let result;
      try { result = await googleJson(context, writeUrl, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ range, majorDimension: 'ROWS', values: [row] }) }); }
      catch (error) {
        if (error.providerRejected) await db.prepare('DELETE FROM meeting_number_reservations WHERE owner_id = ? AND source_id = ? AND idempotency_key = ? AND status = ?').bind(context.userId, sourceId, registration.idempotencyKey, 'writing').run();
        else await db.prepare('UPDATE meeting_number_reservations SET status = ?, updated_at = ? WHERE owner_id = ? AND source_id = ? AND idempotency_key = ?').bind('uncertain', now(), context.userId, sourceId, registration.idempotencyKey).run();
        throw error;
      }
      const rowRange = result.updatedRange || result.updates?.updatedRange;
      if (!rowRange) fail('REGISTRY_WRITE_UNCERTAIN', 'Google 未提供登記位置，請開啟試算表核對，勿重複申請。', 502);
      const readback = await googleJson(context, common + encodeURIComponent(rowRange) + '?valueRenderOption=FORMULA');
      if (cell(readback.values?.[0]?.[inspection.header.map.reference]) !== candidate.reference || cell(readback.values?.[0]?.[inspection.header.map.meetingName]) !== registration.fields.meetingName) fail('REGISTRY_WRITE_UNCERTAIN', '試算表尚未讀回相同登記內容，請開啟字號表核對。', 502);
      const receipt = { ...view(source, inspection, null), registered: true, reference: candidate.reference, issueNumber: issueNumber(candidate.reference, registration.fields.date, timestamp), rowRange, registeredAt: new Date(timestamp).toISOString(), duplicate: false };
      await db.prepare('UPDATE meeting_number_reservations SET status = ?, row_json = ?, updated_at = ? WHERE owner_id = ? AND source_id = ? AND idempotency_key = ?').bind('registered', JSON.stringify(receipt), now(), context.userId, sourceId, registration.idempotencyKey).run();
      return json(receipt);
    } finally { await release(db, context.userId, sourceId, token); }
  }

  async function handleMeetingRegistry(request, env) {
    const path = new URL(request.url).pathname;
    if (!['/api/google/registry/preview', '/api/google/registry/register'].includes(path)) return null;
    try {
      if (path.endsWith('/preview') && request.method === 'GET') return await preview(request, env);
      if (path.endsWith('/register') && request.method === 'POST') return await register(request, env);
      fail('METHOD_NOT_ALLOWED', '請使用指定的字號查詢或登記操作。', 405);
    } catch (error) { return errorResponse(error); }
  }
  return { handleMeetingRegistry };
}

export const handleMeetingRegistry = createMeetingRegistry().handleMeetingRegistry;
