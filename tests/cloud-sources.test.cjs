const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const api = require('../cloud-sources.js');
const personnel = require('../personnel.js');
const personnelImport = require('../personnel-import.js');

const url = 'https://data.example.org/meeting.csv';
const fetchText = (text, type = 'text/csv; charset=utf-8') => async () => new Response(text, { headers: { 'content-type': type } });
const load = (text, kind = 'personnel', extra = {}) => api.load(url, { kind, fetch: fetchText(text), ...extra });

test('normalizes Google Sheets edit links and preserves the exact selected gid', () => {
  assert.deepEqual(api.normalizeURL(' https://docs.google.com/spreadsheets/d/Sheet_123-ab/edit#gid=482 '), {
    url: 'https://docs.google.com/spreadsheets/d/Sheet_123-ab/export?format=csv&gid=482', format: 'csv'
  });
  assert.equal(api.normalizeURL('https://docs.google.com/spreadsheets/d/Test/edit?gid=7#gid=4').url, 'https://docs.google.com/spreadsheets/d/Test/export?format=csv&gid=7');
  assert.equal(api.normalizeURL('https://docs.google.com/spreadsheets/d/Test/edit').url, 'https://docs.google.com/spreadsheets/d/Test/export?format=csv&gid=0');
  assert.throws(() => api.normalizeURL('https://docs.google.com/spreadsheets/d/Test/edit#gid=one'), /gid/);
});

test('converts published Sheets HTML pages into published single-sheet CSV links', () => {
  assert.deepEqual(api.normalizeURL('https://docs.google.com/spreadsheets/d/e/PUB_123/pubhtml?gid=55&single=true'), {
    url: 'https://docs.google.com/spreadsheets/d/e/PUB_123/pub?output=csv&single=true&gid=55', format: 'csv'
  });
  assert.equal(api.normalizeURL('https://docs.google.com/spreadsheets/d/e/PUB_123/pub?output=csv#gid=3').url, 'https://docs.google.com/spreadsheets/d/e/PUB_123/pub?output=csv&single=true&gid=3');
});

test('preserves explicit Google XLSX exports instead of forcing them into CSV mode', () => {
  assert.deepEqual(api.normalizeURL('https://docs.google.com/spreadsheets/d/SYNTHETIC_123/export?format=xlsx&gid=42'), {
    url: 'https://docs.google.com/spreadsheets/d/SYNTHETIC_123/export?format=xlsx', format: 'xlsx'
  });
});

test('accepts direct HTTPS formats while removing fragments and preserving query access tokens', () => {
  assert.deepEqual(api.normalizeURL('https://data.example.org/list.JSON?token=example#section'), { url: 'https://data.example.org/list.JSON?token=example', format: 'json' });
  assert.equal(api.normalizeURL('https://data.example.org/list.xlsx').format, 'xlsx');
  assert.equal(api.normalizeURL('https://data.example.org/feed?output=csv').format, 'csv');
  assert.equal(api.normalizeURL('https://data.example.org/feed').format, 'auto');
});

test('enforces the URL length limit for direct API calls and imported project settings', () => {
  const prefix = 'https://data.example.org/feed?token=';
  assert.equal(api.normalizeURL(prefix + 'a'.repeat(2000 - prefix.length)).url.length, 2000);
  assert.throws(() => api.normalizeURL(prefix + 'a'.repeat(2001 - prefix.length)), /2,000/);
});

test('rejects non-HTTPS, credentials, local/private targets and alternate IPv4 notations', () => {
  for (const source of ['', 'not-url', 'http://data.example.org/list.csv', 'file:///C:/list.csv', 'javascript:alert(1)',
    'https://user:password@data.example.org/list.csv', 'https://localhost/list.csv', 'https://foo.localhost/list.csv',
    'https://files.local/list.csv', 'https://files.internal/list.csv', 'https://127.0.0.1/list.csv', 'https://127.1/list.csv',
    'https://2130706433/list.csv', 'https://0x7f000001/list.csv', 'https://10.2.3.4/list.csv', 'https://172.16.0.1/list.csv',
    'https://192.168.1.1/list.csv', 'https://169.254.169.254/list.csv', 'https://100.64.0.1/list.csv',
    'https://[::1]/list.csv', 'https://[::ffff:127.0.0.1]/list.csv', 'https://[fc00::1]/list.csv', 'https://[fe80::1]/list.csv',
    'https://data.example.org/line\nbreak.csv']) {
    assert.throws(() => api.normalizeURL(source), undefined, source);
  }
  assert.equal(api.normalizeURL('https://8.8.8.8/list.csv').format, 'csv');
});

test('rejects ordinary Drive files, folders and non-Sheets Google documents clearly', () => {
  for (const source of ['https://drive.google.com/file/d/FILE/view', 'https://drive.google.com/drive/folders/FOLDER']) {
    assert.throws(() => api.normalizeURL(source), /Google Drive.*CSV/);
  }
  assert.throws(() => api.normalizeURL('https://docs.google.com/document/d/DOC/edit'), /不是試算表/);
});

test('imports generic Chinese personnel CSV with BOM, leading zero IDs and an explicit field allowlist', async () => {
  const result = await load('\uFEFF姓名,職稱,班級,學號,電子信箱,電話,地址\r\n測試甲,議員,一甲,00123,a@example.org,0900123456,不公開的住址');
  assert.equal(result.entries.length, 1);
  assert.deepEqual(result.entries[0], {
    id: personnel.normalizeDirectory([{ name: '測試甲', studentId: '00123' }])[0].id,
    name: '測試甲', role: '議員', unit: '', className: '一甲', studentId: '00123', email: 'a@example.org'
  });
  assert.deepEqual(result.warnings, []);
  assert.ok(!JSON.stringify(result).includes('0900123456'));
  assert.ok(!JSON.stringify(result).includes('不公開的住址'));
});

test('imports quoted CSV with multiline cells, commas, escaped quotes and a trailing empty field', async () => {
  const result = await load('name,role,studentId,email\r\n"王,小明","第一行\n第二行 ""主席""",00042,\r\n');
  assert.equal(result.entries[0].name, '王,小明');
  assert.equal(result.entries[0].role, '第一行\n第二行 "主席"');
  assert.equal(result.entries[0].studentId, '00042');
  assert.equal(result.entries[0].email, '');
  await assert.rejects(load('name,role\n"沒有結束,主席'), /引號沒有結束/);
  await assert.rejects(load('name,role\n"名字"wrong,主席'), /引號格式/);
});

test('recognizes the original officers sheet and preserves combined roles without unrelated private columns', async () => {
  const result = await load('職稱,,班級,學號,姓名,電話,電子信箱,生日\n學生議會,,,,,,,\n程序委員會,主委,一甲,0001,測試甲,排除電話,a@example.org,排除生日\n法制委員會,主委,一甲,0001,測試甲,排除電話,a@example.org,排除生日');
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].role, '程序委員會 主委、法制委員會 主委');
  assert.equal(result.entries[0].studentId, '0001');
  assert.ok(!JSON.stringify(result).includes('排除'));
});

test('JSON supports arrays and entries, stringifies supplied identifiers, and drops unrelated data', async () => {
  const source = { entries: [{ id: 'staff-1', name: '測試甲', studentId: '0012', className: '一甲', phone: '排除電話', birthday: '排除生日', positions: [{ role: '排除職位' }] }] };
  const result = await load(JSON.stringify(source));
  assert.deepEqual(Object.keys(result.entries[0]).sort(), ['id', 'name', 'role', 'unit', 'className', 'studentId', 'email'].sort());
  assert.equal(result.entries[0].studentId, '0012');
  assert.ok(!JSON.stringify(result).includes('排除'));
  assert.equal((await load('[{"姓名":"測試乙","學號":123}]')).entries[0].studentId, '123');
  await assert.rejects(load('{"notEntries":[]}'), /JSON 須/);
  await assert.rejects(load('[invalid'), /JSON 格式/);
});

test('generic repeated personnel rows preserve concurrent positions within the seven allowed fields', async () => {
  const result = await load('[{"id":"staff-1","name":"測試甲","role":"程序主委","unit":"程序委員會","studentId":"0001"},{"id":"staff-1","name":"測試甲","role":"法制主委","unit":"法制委員會","studentId":"0001"}]');
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].role, '程序主委、法制主委');
  assert.equal(result.entries[0].unit, '程序委員會、法制委員會');
  assert.deepEqual(Object.keys(result.entries[0]).sort(), ['id', 'name', 'role', 'unit', 'className', 'studentId', 'email'].sort());
});

test('invalid emails become warnings, and raw email values are not leaked in warning text', async () => {
  const result = await load('姓名,電子信箱\n測試甲,invalid-private-email');
  assert.equal(result.entries[0].email, '');
  assert.equal(result.warnings.length, 1);
  assert.ok(!result.warnings[0].includes('invalid-private-email'));
});

test('personnel rejects absent names, unrecognized headers, empty tables and more than 2000 records', async () => {
  await assert.rejects(load('職稱,學號\n議員,001'), /找不到姓名表頭/);
  await assert.rejects(load('姓名,職稱\n,議員'), /缺少姓名/);
  await assert.rejects(load('姓名,職稱\n'), /沒有可同步/);
  await assert.rejects(load('[]'), /沒有可同步/);
  const tooMany = Array.from({ length: 2001 }, (_, index) => ({ name: '測試' + index, id: 'p-' + index }));
  await assert.rejects(load(JSON.stringify(tooMany)), /2,000/);
  await assert.rejects(load('姓名,姓名\n甲,乙'), /表頭重複/);
});

test('meeting numbers import exactly supplied references without allocating or guessing unused numbers', async () => {
  const result = await load('會議字號,會議名稱,完整發文字號,狀態,日期,其他欄位\nSC-0012,測試會議,北科學生議字第1150012號,已使用,115/10/15,排除\n00015,第二次會議,,未使用,,排除', 'numbers');
  assert.deepEqual(result, { entries: [
    { reference: 'SC-0012', meetingName: '測試會議', issueNumber: '北科學生議字第1150012號', status: '已使用', date: '115/10/15' },
    { reference: '00015', meetingName: '第二次會議', issueNumber: '', status: '未使用', date: '' }
  ], warnings: [] });
  assert.equal(result.entries.length, 2);
});

test('meeting-date header aliases preserve supplied ROC date text and omit unrelated workflow columns', async () => {
  const result = await load('字號,會議名稱,會議日期,提案人,紀錄,成會\nSYNTHETIC-001,合成測試會議,115.07.01,合成提案欄,合成紀錄欄,合成成會欄', 'numbers');
  assert.deepEqual(result.entries, [{ reference: 'SYNTHETIC-001', meetingName: '合成測試會議', issueNumber: '', status: '', date: '115.07.01' }]);
});

test('meeting numbers support English JSON fields and reject blank, duplicate and excess records', async () => {
  assert.equal((await load('[{"reference":"00001","meetingName":"會議"}]', 'numbers')).entries[0].reference, '00001');
  assert.equal((await load('字號,會議名稱\nSC-0001,會議', 'numbers')).entries[0].reference, 'SC-0001');
  await assert.rejects(load('會議名稱\n會議', 'numbers'), /找不到會議字號表頭/);
  await assert.rejects(load('[{"meetingName":"會議"}]', 'numbers'), /缺少會議字號/);
  await assert.rejects(load('[{"reference":"SC-1"},{"reference":"sc-1"}]', 'numbers'), /重複/);
  await assert.rejects(load('會議字號\n', 'numbers'), /沒有可同步/);
  await assert.rejects(load(JSON.stringify(Array.from({ length: 2001 }, (_, i) => ({ reference: 'SC-' + i }))), 'numbers'), /2,000/);
});

test('requests are read-only with no credentials, referrer, body, meeting contents or proxy', async () => {
  let seen;
  const result = await api.load('https://data.example.org/public.csv', {
    kind: 'numbers', meetingContents: '此內容不可傳出',
    fetch: async (address, options) => { seen = { address, options }; return new Response('會議字號\nSC-1'); }
  });
  assert.equal(result.entries[0].reference, 'SC-1');
  assert.equal(seen.address, 'https://data.example.org/public.csv');
  assert.equal(seen.options.method, 'GET');
  assert.equal(seen.options.credentials, 'omit');
  assert.equal(seen.options.cache, 'no-store');
  assert.equal(seen.options.referrerPolicy, 'no-referrer');
  assert.equal(seen.options.body, undefined);
  assert.ok(seen.options.signal instanceof AbortSignal);
  assert.ok(!JSON.stringify(seen).includes('此內容不可傳出'));
});

test('Google HTML sign-in pages, scripts and failed fetches produce understandable errors without executing content', async () => {
  global.__cloudExecuted = false;
  await assert.rejects(load('<!doctype html><script>global.__cloudExecuted=true</script>'), /登入頁/);
  await assert.rejects(load('<script>global.__cloudExecuted=true</script>', 'personnel', { fetch: fetchText('<script>global.__cloudExecuted=true</script>', 'text/html') }), /登入頁/);
  assert.equal(global.__cloudExecuted, false);
  delete global.__cloudExecuted;
  await assert.rejects(load('anything', 'personnel', { fetch: async () => { throw new TypeError('Failed to fetch'); } }), /跨來源.*發布到網路/);
  await assert.rejects(load('anything', 'personnel', { fetch: async () => new Response('Denied', { status: 403 }) }), /HTTP 403/);
});

test('401 and 403 errors explain the Drive Excel conversion option without implying private access', async () => {
  for (const status of [401, 403]) {
    await assert.rejects(load('anything', 'personnel', { fetch: async () => new Response('Denied', { status }) }), error => {
      assert.match(error.message, new RegExp('HTTP ' + status));
      assert.match(error.message, /Excel.*另存為 Google 試算表並發布 CSV/);
      assert.match(error.message, /私人來源需要額外授權/);
      assert.match(error.message, /不會使用登入帳號讀取/);
      return true;
    });
  }
});

test('Google CSV export HTTP 400 retries a public XLSX export after cancelling the failed body', async () => {
  const requests = [];
  let cancelled = false, parserCalls = 0;
  const result = await api.load('https://docs.google.com/spreadsheets/d/SYNTHETIC_123/edit#gid=42', {
    kind: 'personnel',
    fetch: async (address, options) => {
      requests.push({ address, options });
      if (requests.length === 1) return { ok: false, status: 400, url: 'https://export.example.org/csv', body: { cancel: async () => { cancelled = true; } } };
      assert.equal(cancelled, true, 'dispose the CSV failure before starting XLSX export');
      return new Response(new Uint8Array([0x50, 0x4b, 3, 4]), { headers: { 'content-type': 'application/octet-stream' } });
    },
    parseWorkbook: bytes => {
      parserCalls += 1;
      assert.deepEqual([...bytes], [0x50, 0x4b, 3, 4]);
      return [[['姓名', '學號'], ['合成人員', '0001']]];
    }
  });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].address, 'https://docs.google.com/spreadsheets/d/SYNTHETIC_123/export?format=csv&gid=42');
  assert.equal(requests[1].address, 'https://docs.google.com/spreadsheets/d/SYNTHETIC_123/export?format=xlsx');
  assert.equal(requests[0].options.signal, requests[1].options.signal);
  for (const { options } of requests) {
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.body, undefined);
  }
  assert.equal(parserCalls, 1);
  assert.equal(result.entries[0].studentId, '0001');
});

test('ordinary URL, published Sheets and explicit XLSX HTTP 400 failures do not trigger a second request', async () => {
  for (const source of [url, 'https://docs.google.com/spreadsheets/d/e/SYNTHETIC_PUB/pubhtml', 'https://docs.google.com/spreadsheets/d/SYNTHETIC_123/export?format=xlsx']) {
    let calls = 0;
    await assert.rejects(api.load(source, { kind: 'numbers', fetch: async () => { calls += 1; return new Response('Invalid format', { status: 400 }); } }), /HTTP 400/);
    assert.equal(calls, 1);
  }
});

test('Google CSV export authentication failures are never retried as XLSX', async () => {
  for (const status of [401, 403]) {
    let calls = 0;
    await assert.rejects(api.load('https://docs.google.com/spreadsheets/d/SYNTHETIC_123/edit', {
      kind: 'personnel', fetch: async () => { calls += 1; return new Response('Denied', { status }); }, parseWorkbook: () => { throw new Error('must not parse'); }
    }), new RegExp('HTTP ' + status));
    assert.equal(calls, 1);
  }
});

test('failed XLSX fallback reports the final response status and keeps caller data untouched', async () => {
  for (const status of [401, 500]) {
    let calls = 0;
    const existing = [{ reference: 'SYNTHETIC-OLD', date: '115.07.01' }];
    const original = JSON.stringify(existing);
    await assert.rejects(api.load('https://docs.google.com/spreadsheets/d/SYNTHETIC_123/edit', {
      kind: 'numbers', existing, fetch: async () => { calls += 1; return new Response('Failed', { status: calls === 1 ? 400 : status }); }
    }), error => { assert.match(error.message, new RegExp('HTTP ' + status)); assert.doesNotMatch(error.message, /HTTP 400/); return true; });
    assert.equal(calls, 2);
    assert.equal(JSON.stringify(existing), original);
  }
});

test('XLSX fallback retains the 5 MB limit', async () => {
  let calls = 0;
  await assert.rejects(api.load('https://docs.google.com/spreadsheets/d/SYNTHETIC_123/edit', {
    kind: 'personnel', fetch: async () => {
      calls += 1;
      if (calls === 1) return new Response('Invalid export', { status: 400 });
      return new Response(new Uint8Array([0x50, 0x4b]), { headers: { 'content-length': String(5 * 1024 * 1024 + 1) } });
    }, parseWorkbook: () => { throw new Error('must not parse oversized data'); }
  }), /5 MB/);
  assert.equal(calls, 2);
});

test('Google CSV-to-XLSX fallback shares one 15-second deadline and abort controller across both requests', async () => {
  let fire, timerCalls = 0, requestCalls = 0, cleared = false;
  let markStarted;
  const started = new Promise(resolve => { markStarted = resolve; });
  const signals = [];
  const context = { URL, URLSearchParams, AbortController, TextDecoder, Uint8Array,
    MeetingPersonnel: personnel, MeetingPersonnelImport: personnelImport,
    setTimeout: (callback, milliseconds) => { timerCalls += 1; assert.equal(milliseconds, 15000); fire = callback; return 123; },
    clearTimeout: value => { assert.equal(value, 123); cleared = true; }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../cloud-sources.js'), 'utf8'), context);
  const promise = context.MeetingCloudSources.load('https://docs.google.com/spreadsheets/d/SYNTHETIC_123/edit', {
    kind: 'personnel', fetch: async (_, options) => {
      requestCalls += 1; signals.push(options.signal);
      if (requestCalls === 1) return new Response('Invalid export', { status: 400 });
      markStarted();
      return new Promise(() => {});
    }
  });
  await started;
  assert.equal(timerCalls, 1, 'the fallback must not reset the timeout');
  fire();
  await assert.rejects(promise, /超過 15 秒/);
  assert.equal(requestCalls, 2);
  assert.equal(signals[0], signals[1]);
  assert.equal(signals[1].aborted, true);
  assert.equal(cleared, true);
});

test('redirect responses are checked for local destinations before reading their bodies', async () => {
  let read = false;
  await assert.rejects(api.load(url, { kind: 'personnel', fetch: async () => ({ ok: true, url: 'https://127.0.0.1/secret', headers: new Headers(), arrayBuffer: async () => { read = true; return new ArrayBuffer(0); } }) }), /本機/);
  assert.equal(read, false);
});

test('5 MB limit is enforced using both declared length and bounded streaming reads', async () => {
  let cancelCount = 0, readCount = 0;
  await assert.rejects(api.load(url, { kind: 'personnel', fetch: async () => ({ ok: true, headers: new Headers({ 'content-length': String(5 * 1024 * 1024 + 1) }), body: { cancel: async () => { cancelCount += 1; }, getReader() { throw new Error('must not read'); } } }) }), /5 MB/);
  await assert.rejects(api.load(url, { kind: 'personnel', fetch: async () => ({ ok: true, headers: new Headers(), body: { getReader: () => ({
    read: async () => { readCount += 1; return { done: false, value: new Uint8Array(3 * 1024 * 1024) }; },
    cancel: async () => { cancelCount += 1; }, releaseLock() {}
  }) } }) }), /5 MB/);
  assert.equal(readCount, 2);
  assert.equal(cancelCount, 2);
});

test('fallback arrayBuffer reads also reject more than 5 MB', async () => {
  await assert.rejects(api.load(url, { kind: 'personnel', fetch: async () => ({ ok: true, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(5 * 1024 * 1024 + 1) }) }), /5 MB/);
});

test('XLSX parser receives bytes and multiple worksheets are read without importing unrelated worksheets', async () => {
  let supplied;
  const result = await api.load('https://data.example.org/personnel.xlsx', {
    kind: 'personnel', fetch: async () => new Response(new Uint8Array([0x50, 0x4b, 3, 4])),
    parseWorkbook: async bytes => { supplied = bytes; return [[['統計'], [32]], [['姓名', '學號'], ['測試甲', '0001']], [['班級', '學號', '姓名', '電子信箱']]]; }
  });
  assert.ok(supplied instanceof Uint8Array);
  assert.equal(result.entries[0].studentId, '0001');
  assert.equal(result.warnings.length, 1);
  await assert.rejects(api.load('https://data.example.org/file.xlsx', { kind: 'numbers', fetch: async () => new Response(new Uint8Array([0x50, 0x4b])) }), /XLSX 讀取模組/);
  await assert.rejects(api.load('https://data.example.org/file.xlsx', { kind: 'numbers', fetch: async () => new Response(new Uint8Array([0x50, 0x4b])), parseWorkbook: () => [[['不相符的欄位']]] }), /找不到會議字號表頭/);
});

test('original officers and empty new-student worksheets ignore nameless side statistics without losing valid officers', async () => {
  const result = await api.load('https://data.example.org/synthetic-personnel.xlsx', {
    kind: 'personnel', fetch: async () => new Response(new Uint8Array([0x50, 0x4b, 3, 4])),
    parseWorkbook: () => [
      [
        ['職稱', '', '班級', '學號', '姓名', '電話', '電子信箱'],
        ['學生議會'],
        ['程序委員會', '主委', '合成一甲', '0001', '合成人員', '不匯入電話', 'synthetic@example.org']
      ],
      [
        ['班級', '學號', '姓名', '電子信箱', '', '', '統計人數'],
        ['', '', '', '', '', '', 0],
        ['', '', '', '', '', '', '合計', 1],
        ['', '', '', '', '', '', '公式快取結果', 32]
      ]
    ]
  });
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].name, '合成人員');
  assert.equal(result.entries[0].role, '程序委員會 主委');
  assert.equal(result.entries[0].studentId, '0001');
  assert.deepEqual(result.warnings, []);
  assert.ok(!JSON.stringify(result).includes('統計'));
});

test('XLSX malformed or ambiguous data aborts rather than skipping a valid-schema sheet with errors', async () => {
  await assert.rejects(api.load('https://data.example.org/file.xlsx', { kind: 'numbers', fetch: async () => new Response(new Uint8Array([0x50, 0x4b])), parseWorkbook: () => [[['會議字號', '會議名稱'], ['', '缺號會議']], [['會議字號'], ['SC-1']]] }), /缺少會議字號/);
});

test('caller abort cancels even a fetch implementation which ignores the signal', async () => {
  const controller = new AbortController();
  const promise = api.load(url, { kind: 'personnel', signal: controller.signal, fetch: async () => new Promise(() => {}) });
  controller.abort();
  await assert.rejects(promise, /已取消/);
  await assert.rejects(api.load(url, { kind: 'personnel', signal: controller.signal, fetch: async () => { throw new Error('must not fetch'); } }), /已取消/);
});

test('fixed 15-second timeout aborts hung requests and does not wait for fetch cancellation', async () => {
  let fire, cleared = false, signal;
  const context = { URL, URLSearchParams, AbortController, TextDecoder, Uint8Array, console,
    MeetingPersonnel: personnel, MeetingPersonnelImport: personnelImport,
    setTimeout: (callback, milliseconds) => { assert.equal(milliseconds, 15000); fire = callback; return 123; },
    clearTimeout: value => { assert.equal(value, 123); cleared = true; }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../cloud-sources.js'), 'utf8'), context);
  const promise = context.MeetingCloudSources.load(url, { kind: 'personnel', fetch: async (_, options) => { signal = options.signal; return new Promise(() => {}); } });
  fire();
  await assert.rejects(promise, /超過 15 秒/);
  assert.equal(signal.aborted, true);
  assert.equal(cleared, true);
});

test('browser UMD supports injected personnel modules and produces the same minimal output', async () => {
  const context = { URL, URLSearchParams, AbortController, TextDecoder, Uint8Array, setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../cloud-sources.js'), 'utf8'), context);
  const result = await context.MeetingCloudSources.load(url, { kind: 'personnel', fetch: fetchText('姓名,學號\n測試甲,0001'), personnel, personnelImport });
  assert.equal(result.entries[0].studentId, '0001');
  assert.deepEqual(Object.keys(result.entries[0]).sort(), ['id', 'name', 'role', 'unit', 'className', 'studentId', 'email'].sort());
});
