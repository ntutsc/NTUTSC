const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const registryModule = import('../server/meeting-registry.mjs');
const authModule = import('../server/google-auth.mjs');
const SOURCE = 'native_source_123456789', EXCEL = 'excel_source_123456789', CONVERTED = 'converted_sheet_123456789';
const ORIGIN = 'https://meeting.example.chatgpt.site', ROOT = '1hDR3srjnlMMPnJTB3h2e3oUp83EN1x8t';
const NATIVE = 'application/vnd.google-apps.spreadsheet', XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const registration = (overrides = {}) => ({ source: SOURCE, idempotencyKey: 'test_registration_0001', meetingName: '115 十月份學權常會', date: '115.10.20', time: '14:00', chair: '測試主席', convener: '測試召集人', recorder: '測試紀錄', proposalAuthor: '測試提案人', committee: '學權委員會', ...overrides });
function request(path, body, { user = 'owner-1', origin = ORIGIN, method = body ? 'POST' : 'GET' } = {}) {
  const headers = { origin }; if (user) headers['oai-authenticated-user-id'] = user;
  if (body) headers['content-type'] = 'application/json';
  return new Request(ORIGIN + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
}
function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE meeting_registry_sources(owner_id TEXT NOT NULL,source_id TEXT NOT NULL,spreadsheet_id TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(owner_id,source_id));
    CREATE TABLE meeting_number_reservations(owner_id TEXT NOT NULL,source_id TEXT NOT NULL,idempotency_key TEXT NOT NULL,request_json TEXT NOT NULL,reference TEXT NOT NULL,status TEXT NOT NULL,row_json TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(owner_id,source_id,idempotency_key),UNIQUE(owner_id,source_id,reference));
    CREATE TABLE meeting_registry_locks(owner_id TEXT NOT NULL,source_id TEXT NOT NULL,lock_token TEXT NOT NULL,lock_until INTEGER NOT NULL,PRIMARY KEY(owner_id,source_id));
  `);
  return { sqlite, prepare(sql) { const statement = sqlite.prepare(sql); return { bind(...values) { return {
    async first() { return statement.get(...values) || null; }, async all() { return { results: statement.all(...values) }; }, async run() { return { meta: { changes: Number(statement.run(...values).changes) } }; },
  }; } }; } };
}

async function harness(options = {}) {
  const { createMeetingRegistry } = await registryModule, { AppError } = await authModule;
  const DB = database(), calls = [], writes = [], required = [], files = new Map();
  const rows = options.rows || [['字號', '會議名稱', '會議日期', '提案人', '紀錄', '主席'], ['SC-210001', '既有會議', '115.10.01'], ['SC-210002'], ['SC-210003']];
  const tabs = options.tabs || [{ sheetId: 7, title: '最新會議', gridProperties: { rowCount: 45, columnCount: 6 } }];
  let time = 1780000000000, imports = 0, loseWrite = !!options.loseWrite, loseImport = !!options.loseImport;
  files.set(SOURCE, { id: SOURCE, name: '會議字號', mimeType: NATIVE, capabilities: { canEdit: true } });
  files.set(EXCEL, { id: EXCEL, name: '21th會議字號暨狀態.xlsx', mimeType: XLSX, capabilities: { canEdit: true } });
  files.set(ROOT, { id: ROOT, name: '歸檔', mimeType: 'application/vnd.google-apps.folder', capabilities: { canEdit: true } });
  function valuesFor(range) {
    const match = /![A-Z]+(\d+):[A-Z]+(\d+)?$/.exec(range);
    assert.ok(match, 'A1 range is bounded for reads: ' + range);
    return rows.slice(Number(match[1]) - 1, match[2] ? Number(match[2]) : rows.length).map(row => [...row]);
  }
  const api = createMeetingRegistry({ now: () => time,
    requireConnection: async (req, env, policy) => {
      const userId = req.headers.get('oai-authenticated-user-id'); if (!userId) throw new AppError('SIGN_IN_REQUIRED', '請登入', 401);
      required.push(policy.requiredScopes);
      if (options.denyScopes) throw new AppError('GOOGLE_SCOPE_UPGRADE_REQUIRED', '請重新授權', 409);
      return { userId, accessToken: 'synthetic-server-token', account: 'ntut_sc@mail.ntut.edu.tw', driveReady: true, registryReady: true };
    }, fetch: async (url, init = {}) => {
      calls.push({ url, init }); const parsed = new URL(url);
      assert.equal(init.redirect, 'manual'); assert.equal(init.headers.authorization, 'Bearer synthetic-server-token');
      if (parsed.pathname.startsWith('/drive/v3/files/')) {
        const id = parsed.pathname.slice('/drive/v3/files/'.length);
        if (parsed.searchParams.get('alt') === 'media') return new Response(new Uint8Array([80, 75, 3, 4]), { headers: { 'content-type': XLSX } });
        return files.has(id) ? Response.json(files.get(id)) : Response.json({}, { status: 404 });
      }
      if (parsed.pathname === '/drive/v3/files') return Response.json({ files: imports ? [files.get(CONVERTED)] : [] });
      if (parsed.pathname === '/upload/drive/v3/files') {
        imports++; assert.equal(init.method, 'POST');
        assert.match(init.headers['content-type'], /^multipart\/related; boundary=/);
        const content = await init.body.text(); assert.match(content, new RegExp(ROOT)); assert.match(content, /meetingRegistrySource/); assert.match(content, /application\/vnd\.google-apps\.spreadsheet/);
        files.set(CONVERTED, { id: CONVERTED, name: '線上字號登記', mimeType: NATIVE, capabilities: { canEdit: true } });
        if (loseImport) { loseImport = false; throw new TypeError('synthetic-private-import-transport'); }
        return Response.json(files.get(CONVERTED));
      }
      const sheet = /^\/v4\/spreadsheets\/([^/]+)(.*)$/.exec(parsed.pathname);
      assert.ok(sheet, 'Only fixed Google endpoints are called');
      if (!sheet[2]) return Response.json({ spreadsheetId: sheet[1], sheets: tabs.map(properties => ({ properties })) });
      assert.ok(sheet[2].startsWith('/values/'));
      const range = decodeURIComponent(sheet[2].slice('/values/'.length)).replace(/:append$/, '');
      if (!init.method || init.method === 'GET') {
        if (options.changeBeforeWrite && /!A3:F3$/.test(range)) return Response.json({ values: [['SC-210002', '其他人剛登記']] });
        return Response.json({ values: valuesFor(range) });
      }
      assert.equal(parsed.searchParams.get('valueInputOption'), 'RAW');
      if (options.rejectWrite) return Response.json({}, { status: options.rejectWrite });
      const body = JSON.parse(init.body); writes.push({ range, method: init.method, body });
      if (options.beforeWrite) await options.beforeWrite();
      let rowIndex;
      if (init.method === 'POST') { assert.equal(parsed.searchParams.get('insertDataOption'), 'INSERT_ROWS'); rowIndex = rows.length; }
      else rowIndex = Number(/![A-Z]+(\d+)/.exec(range)[1]) - 1;
      rows[rowIndex] = body.values[0];
      if (loseWrite) { loseWrite = false; throw new TypeError('synthetic-private-write-transport'); }
      const updatedRange = "'最新會議'!A" + (rowIndex + 1) + ':F' + (rowIndex + 1);
      return Response.json(init.method === 'POST' ? { updates: { updatedRange } } : { updatedRange });
    } });
  return { api, DB, env: { DB }, calls, writes, required, rows, files, get imports() { return imports; }, advance(value) { time += value; },
    register(input = registration(), settings) { return api.handleMeetingRegistry(request('/api/google/registry/register', input, settings), { DB }); },
    preview(source = SOURCE, extra = '') { return api.handleMeetingRegistry(request('/api/google/registry/preview?source=' + source + extra), { DB }); },
  };
}

test('source parsing accepts only fixed Google Sheets IDs and HTTPS links', async () => {
  const { parseRegistrySource } = await registryModule;
  assert.equal(parseRegistrySource(SOURCE), SOURCE);
  assert.equal(parseRegistrySource('https://docs.google.com/spreadsheets/d/' + SOURCE + '/edit?gid=1'), SOURCE);
  for (const value of ['https://evil.example/spreadsheets/d/' + SOURCE, 'https://docs.google.com@evil.example/spreadsheets/d/' + SOURCE, 'http://docs.google.com/spreadsheets/d/' + SOURCE, 'https://docs.google.com:8443/spreadsheets/d/' + SOURCE, 'short', '../secret']) assert.throws(() => parseRegistrySource(value), { code: 'REGISTRY_SOURCE_INVALID' });
});

test('number allocation consumes populated meetings and notes, fills unused preprinted number before advancing', async () => {
  const { registryHeader, selectRegistryCandidate } = await registryModule;
  const rows = [['字號', '會議名稱', '會議日期', '備註'], ['SC-210001', '第一次'], ['SC-210002', '', '', '=IF(1,1,0)'], ['SC-210003'], ['SC-210004']];
  const header = registryHeader(rows); assert.equal(header.rowIndex, 0);
  const next = selectRegistryCandidate(rows, header); assert.equal(next.reference, 'SC-210003'); assert.equal(next.rowIndex, 3);
  assert.equal(selectRegistryCandidate(rows, header, ['SC-210003']).reference, 'SC-210004');
});

test('allocation finds unused gaps without overwriting rows and preserves committee series', async () => {
  const { registryHeader, selectRegistryCandidate } = await registryModule;
  const rows = [['字號', '會議名稱'], ['SC-19C001', '第一次'], ['SC-19C003', '第三次']];
  const next = selectRegistryCandidate(rows, registryHeader(rows)); assert.equal(next.reference, 'SC-19C002'); assert.equal(next.rowIndex, null);
});

test('duplicate spreadsheet numbers stop allocation rather than selecting a conflicting row', async () => {
  const { registryHeader, selectRegistryCandidate } = await registryModule;
  const rows = [['字號', '會議名稱'], ['SC-210001', '第一次'], ['SC-210001']];
  assert.throws(() => selectRegistryCandidate(rows, registryHeader(rows)), { code: 'REGISTRY_DUPLICATE_NUMBER' });
});

test('preview reads only, returns exact grounded tab and skips already reserved numbers', async () => {
  const h = await harness();
  h.DB.sqlite.prepare('INSERT INTO meeting_number_reservations VALUES(?,?,?,?,?,?,?,?,?)').run('owner-1', SOURCE, 'reserved-registration', '{}', 'SC-210002', 'uncertain', null, 1, 1);
  const response = await h.preview(), data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.candidate.reference, 'SC-210003'); assert.equal(data.sheetId, 7); assert.equal(data.sheetTitle, '最新會議');
  assert.equal(h.writes.length, 0); assert.equal(h.imports, 0); assert.equal(h.required[0].length, 2);
  assert.doesNotMatch(JSON.stringify(data), /synthetic-server-token|owner-1/);
});

test('register fills only unused row, writes RAW literal content, reads it back, and returns canonical link', async () => {
  const h = await harness(), original = JSON.stringify(h.rows[1]);
  const response = await h.register(registration({ meetingName: '=IMPORTXML("https://invalid.example", "//x")' }));
  const data = await response.json(); assert.equal(response.status, 200, JSON.stringify(data)); assert.equal(data.registered, true); assert.equal(data.reference, 'SC-210002'); assert.equal(data.duplicate, false);
  assert.equal(data.spreadsheetUrl, 'https://docs.google.com/spreadsheets/d/' + SOURCE + '/edit');
  assert.equal(data.issueNumber, '北科大學自(115)議字第 SC-210002 號');
  assert.equal(h.writes.length, 1); assert.equal(h.writes[0].method, 'PUT'); assert.equal(h.rows[2][1], '=IMPORTXML("https://invalid.example", "//x")');
  assert.equal(JSON.stringify(h.rows[1]), original); assert.equal(h.rows[2][2], '115.10.20'); assert.equal(h.rows[2][3], '測試提案人'); assert.equal(h.rows[2][4], '測試紀錄');
  assert.equal(h.DB.sqlite.prepare('SELECT status FROM meeting_number_reservations').get().status, 'registered');
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) AS n FROM meeting_registry_locks').get().n, 0);
});

test('idempotent repeated registration returns prior receipt without another write or number', async () => {
  const h = await harness(); await h.register(); const calls = h.calls.length;
  const response = await h.register(), data = await response.json();
  assert.equal(data.duplicate, true); assert.equal(data.reference, 'SC-210002'); assert.equal(h.writes.length, 1); assert.equal(h.calls.length, calls);
  const changed = await h.register(registration({ meetingName: 'changed meeting' })); assert.equal(changed.status, 409); assert.equal((await changed.json()).error, 'REGISTRY_IDEMPOTENCY_CONFLICT');
});

test('a missing series gap appends with INSERT_ROWS and leaves existing data untouched', async () => {
  const h = await harness({ rows: [['字號', '會議名稱', '會議日期', '提案人', '紀錄', '主席'], ['SC-210001', '一次'], ['SC-210003', '三次']] });
  const before = JSON.stringify(h.rows);
  const response = await h.register(), data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data)); assert.equal(data.reference, 'SC-210002'); assert.equal(h.writes[0].method, 'POST');
  assert.equal(JSON.stringify(h.rows.slice(0, 3)), before);
});

test('same owner concurrent registrations use a durable per-source lease and only one writes', async () => {
  let unblock; const held = new Promise(resolve => { unblock = resolve; }); let entered;
  const enteredPromise = new Promise(resolve => { entered = resolve; });
  const h = await harness({ beforeWrite: async () => { entered(); await held; } });
  const first = h.register(); await enteredPromise;
  const second = await h.register(registration({ idempotencyKey: 'second_registration_0002' }));
  assert.equal(second.status, 409); assert.equal((await second.json()).error, 'REGISTRY_BUSY');
  unblock(); assert.equal((await first).status, 200); assert.equal(h.writes.length, 1);
});

test('lost write response recovers by reading exact existing registration without re-appending', async () => {
  const h = await harness({ loseWrite: true });
  const first = await h.register(); assert.equal(first.status, 502); assert.equal((await first.json()).error, 'REGISTRY_GOOGLE_UNAVAILABLE');
  assert.equal(h.DB.sqlite.prepare('SELECT status FROM meeting_number_reservations').get().status, 'uncertain');
  const second = await h.register(), recovered = await second.json();
  assert.equal(second.status, 200, JSON.stringify(recovered)); assert.equal(recovered.reference, 'SC-210002'); assert.equal(recovered.duplicate, true); assert.equal(h.writes.length, 1);
});

test('external edit before an unused row write is detected and never overwritten', async () => {
  const h = await harness({ changeBeforeWrite: true }); const response = await h.register();
  assert.equal(response.status, 409); assert.equal((await response.json()).error, 'REGISTRY_ROW_CHANGED'); assert.equal(h.writes.length, 0);
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) AS n FROM meeting_number_reservations').get().n, 0);
});

test('an explicit Google write rejection releases reservation while a server failure preserves uncertainty', async () => {
  const rejected = await harness({ rejectWrite: 403 }); const response = await rejected.register();
  assert.equal(response.status, 403); assert.equal(rejected.DB.sqlite.prepare('SELECT count(*) AS n FROM meeting_number_reservations').get().n, 0);
  const ambiguous = await harness({ rejectWrite: 500 }); assert.equal((await ambiguous.register()).status, 502);
  assert.equal(ambiguous.DB.sqlite.prepare('SELECT status FROM meeting_number_reservations').get().status, 'uncertain');
  const retry = await ambiguous.register(); assert.equal((await retry.json()).error, 'REGISTRY_WRITE_UNCERTAIN'); assert.equal(ambiguous.writes.length, 0);
});

test('Excel preview reports required native conversion without creating files', async () => {
  const h = await harness(); const response = await h.preview(EXCEL), data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.requiresConversion, true); assert.equal(data.candidate, null); assert.equal(h.imports, 0); assert.equal(h.writes.length, 0);
});

test('Excel registration converts once beneath requested root and canonical URL shares reservations with original source', async () => {
  const h = await harness();
  const first = await h.register(registration({ source: EXCEL })), data = await first.json();
  assert.equal(first.status, 200, JSON.stringify(data)); assert.equal(data.converted, true); assert.equal(data.spreadsheetId, CONVERTED); assert.equal(h.imports, 1); assert.equal(data.reference, 'SC-210002');
  const repeat = await h.register(registration({ source: CONVERTED })); assert.equal(repeat.status, 200); assert.equal((await repeat.json()).duplicate, true); assert.equal(h.imports, 1); assert.equal(h.writes.length, 1);
  const next = await h.register(registration({ source: EXCEL, idempotencyKey: 'next_registration_0002', meetingName: '下一次會議' })); assert.equal((await next.json()).reference, 'SC-210003'); assert.equal(h.imports, 1);
  assert.equal(h.files.get(EXCEL).mimeType, XLSX);
});

test('lost conversion response reconciles appProperties and creates no duplicate copy', async () => {
  const h = await harness({ loseImport: true });
  const first = await h.register(registration({ source: EXCEL })); assert.equal(first.status, 502); assert.equal(h.imports, 1);
  const retry = await h.register(registration({ source: EXCEL })), data = await retry.json();
  assert.equal(retry.status, 200, JSON.stringify(data)); assert.equal(data.converted, true); assert.equal(h.imports, 1); assert.equal(h.writes.length, 1);
});

test('wrong methods, missing identity, scope downgrade, bad origin, and invalid input do not write', async () => {
  const h = await harness();
  assert.equal((await h.api.handleMeetingRegistry(request('/other'), h.env)), null);
  assert.equal((await h.api.handleMeetingRegistry(request('/api/google/registry/register'), h.env)).status, 405);
  assert.equal((await h.register(registration(), { user: null })).status, 401);
  assert.equal((await h.register(registration(), { origin: 'https://other.example' })).status, 403);
  assert.equal((await h.register(registration({ idempotencyKey: 'short' }))).status, 400);
  assert.equal((await h.register(registration({ meetingName: '' }))).status, 400);
  assert.equal((await h.preview(SOURCE, '&sheetId=999')).status, 409);
  const downgraded = await harness({ denyScopes: true }); assert.equal((await downgraded.register()).status, 409);
  assert.equal(h.writes.length, 0); assert.equal(downgraded.calls.length, 0);
});

test('wide or unrecognized tabs stop safely and explicit tab selection is validated', async () => {
  const h = await harness({ tabs: [{ sheetId: 8, title: '非字號', gridProperties: { rowCount: 30, columnCount: 100 } }] });
  assert.equal((await h.preview()).status, 409); assert.equal(h.writes.length, 0);
  const missing = await harness({ rows: [['無關欄位'], ['其他內容']] }); assert.equal((await missing.preview()).status, 409);
});

test('excessive allocated blank rows stop with an actionable error before reserving or writing a number', async () => {
  const h = await harness({ tabs: [{ sheetId: 7, title: '最新會議', gridProperties: { rowCount: 500031, columnCount: 6 } }] });
  const response = await h.register(), body = await response.json();
  assert.equal(response.status, 409);
  assert.equal(body.error, 'REGISTRY_READ_BUDGET');
  assert.match(body.message, /空白列.*刪除.*正確.*分頁/);
  assert.equal(h.writes.length, 0);
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) AS n FROM meeting_number_reservations').get().n, 0);
  assert.equal(h.calls.filter(call => new URL(call.url).pathname.includes('/values/')).length, 1, 'Read only the header instead of exhausting the Worker request budget.');
});

test('a large but supported grid reads all allocated rows within the bounded page budget', async () => {
  const h = await harness({ tabs: [{ sheetId: 7, title: '最新會議', gridProperties: { rowCount: 49030, columnCount: 6 } }] });
  const response = await h.preview(), body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.candidate.reference, 'SC-210002');
  assert.equal(h.calls.filter(call => new URL(call.url).pathname.includes('/values/')).length, 99);
  assert.equal(h.writes.length, 0);
});
