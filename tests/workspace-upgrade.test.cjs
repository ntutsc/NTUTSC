const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const workspace = require('../workspace-tools.js');
const personnel = require('../personnel.js');
const core = require('../core.js');
const delivery = require('../delivery.js');
const personnelModule = import('../server/cloud-personnel.mjs');
const authModule = import('../server/google-auth.mjs');
const SOURCE = 'personnel_source_123456789';
const NATIVE = 'application/vnd.google-apps.spreadsheet';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

test('history links allow only actual HTTPS Google Drive folder or file destinations', () => {
  for (const url of ['https://drive.google.com/drive/folders/test_folder?usp=drive_link', 'https://drive.google.com/drive/u/1/folders/test_folder', 'https://drive.google.com/file/d/receipt_file/view']) assert.equal(workspace.driveLink(url), url);
  for (const url of ['javascript:alert(1)', 'http://drive.google.com/drive/folders/test', 'https://drive.google.com.evil.example/drive/folders/test', 'https://attacker@drive.google.com/drive/folders/test', 'https://drive.google.com:444/drive/folders/test', 'https://drive.google.com/redirect?url=https://evil.example', 'https://evil.example/file/d/test/view']) assert.equal(workspace.driveLink(url), '', url);
});

test('registry result links retain Google spreadsheet URLs and reject unrelated destinations', () => {
  const url = 'https://docs.google.com/spreadsheets/d/source_sheet/edit#gid=7';
  assert.equal(workspace.sheetLink(url), url);
  for (const bad of ['https://docs.google.com.evil.example/spreadsheets/d/source_sheet/edit', 'https://user@docs.google.com/spreadsheets/d/source_sheet/edit', 'http://docs.google.com/spreadsheets/d/source_sheet/edit', 'https://docs.google.com/document/d/source_sheet/edit']) assert.equal(workspace.sheetLink(bad), '');
});

test('history timestamps use Taiwan time independently of the host time zone', () => {
  const timestamp = Date.parse('2026-10-16T16:05:06Z');
  assert.equal(workspace.time(timestamp), workspace.time('2026-10-16T16:05:06Z'));
  assert.match(workspace.time(timestamp), /2026.*10.*17.*00:05:06/);
  assert.equal(workspace.time('not-a-time'), '');
  assert.equal(workspace.time(undefined), '');
});

test('all student councillors appear in the council unit filter across primary and additional positions', () => {
  const records = personnel.normalizeDirectory([
    { name: '議員甲', role: '學生議員', unit: '工程學院' },
    { name: '議員乙', role: '委員', unit: '學權委員會', positions: [{ role: '學生議員', unit: '設計學院' }] },
    { name: '議員丙', role: '秘書', unit: '學生議會秘書處' },
    { name: '行政丁', role: '承辦人', unit: '學生自治會' },
  ]);
  assert.deepEqual(personnel.filterDirectory(records, { unit: '學生議會' }).map(p => p.name), ['議員甲', '議員乙', '議員丙']);
  assert.deepEqual(personnel.filterDirectory(records, { unit: '學生自治會' }).map(p => p.name), ['行政丁']);
  assert.equal(personnel.units(records).filter(unit => unit === '學生議會').length, 1);
});

test('new attendance categories survive roster parsing and personnel selection, including custom text', () => {
  const input = [{ name: '出席兼副本', category: '出席及副本', email: 'one@example.invalid' }, { name: '自訂人員', category: '自訂', customCategory: '提案說明人', email: 'two@example.invalid' }];
  const parsed = core.parseRoster(JSON.stringify(input), 'json');
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.participants[0].category, 'present_copy');
  assert.equal(parsed.participants[1].category, 'custom');
  assert.equal(parsed.participants[1].customCategory, '提案說明人');
  const selected = personnel.mergeSelection([], [{ id: 'custom-person', ...parsed.participants[1] }]);
  assert.equal(selected[0].customCategory, '提案說明人');
  const html = personnel.renderList([{ id: 'custom-person', name: '自訂人員' }], [{ directoryId: 'custom-person', category: 'custom', customCategory: '"><script>alert(1)</script>' }]);
  assert.doesNotMatch(html, /<option value="(?:present_copy|copy|custom)"/);
  assert.match(html, /<option value="observer"/);
  assert.doesNotMatch(html, /<script>/);
});

test('directory email addresses supply CC recipients without manual re-entry for all attendance categories', () => {
  const people = ['present', 'observer', 'copy', 'present_copy', 'custom'].map((category, i) => ({ name: '測試' + i, category, email: `person${i}@example.invalid` }));
  const result = delivery.collectRecipients(people);
  assert.deepEqual(result.cc, people.map(p => p.email));
  assert.deepEqual(result.missing, []);
});

function pickerContainer() {
  class Element {
    constructor() { this.children = new Map(); this.listeners = new Map(); this.dataset = {}; this.value = ''; }
    querySelector(selector) { if (!this.children.has(selector)) this.children.set(selector, new Element()); return this.children.get(selector); }
    addEventListener(type, handler) { this.listeners.set(type, handler); }
    removeEventListener(type) { this.listeners.delete(type); }
    focus() {}
    contains() { return true; }
    replaceChildren() { this.children.clear(); }
  }
  return new Element();
}

test('custom attendance label survives picker selection, contact refresh, and restored missing-directory entries', () => {
  const container = pickerContainer();
  const picker = personnel.mount(container, { directory: [{ id: 'person-one', name: '測試甲', role: '學生議員' }], selected: [{ directoryId: 'person-one', category: 'custom', customCategory: '提案說明人' }] });
  assert.equal(picker.getSelected()[0].customCategory, '提案說明人');
  picker.setDirectory([{ id: 'person-one', name: '測試甲', role: '學生議員', email: 'new@example.invalid' }]);
  assert.equal(picker.getSelected()[0].customCategory, '提案說明人');
  assert.equal(picker.getSelected()[0].email, 'new@example.invalid');
  picker.setSelected([{ id: 'person-removed', directoryId: 'person-removed', directorySource: 'personnel', name: '先前名冊人員', category: 'custom', customCategory: '受邀報告人' }]);
  assert.equal(picker.getSelected()[0].customCategory, '受邀報告人');
});

test('private personnel source parser does not accept arbitrary URLs or embedded credentials', async () => {
  const { personnelSource } = await personnelModule;
  assert.equal(personnelSource(SOURCE), SOURCE);
  assert.equal(personnelSource('https://docs.google.com/spreadsheets/d/' + SOURCE + '/edit'), SOURCE);
  assert.equal(personnelSource('https://drive.google.com/file/d/' + SOURCE + '/view'), SOURCE);
  for (const source of ['https://evil.example/file/d/' + SOURCE, 'http://docs.google.com/spreadsheets/d/' + SOURCE + '/edit', 'https://secret@docs.google.com/spreadsheets/d/' + SOURCE + '/edit', 'https://docs.google.com:444/spreadsheets/d/' + SOURCE + '/edit']) assert.throws(() => personnelSource(source), { code: 'INVALID_PERSONNEL_SOURCE' });
});

async function personnelHarness({ mimeType = NATIVE, name = '人事名冊', scopes = 'https://www.googleapis.com/auth/drive', rejectAuth = false, content = new Uint8Array([80, 75, 3, 4]) } = {}) {
  const { createCloudPersonnel } = await personnelModule, { AppError } = await authModule;
  const calls = [];
  const handle = createCloudPersonnel({
    auth: async () => { if (rejectAuth) throw new AppError('SIGN_IN_REQUIRED', '請先登入', 401); return { userId: 'synthetic-owner', accessToken: 'synthetic-token', connection: { scopes } }; },
    fetch: async (url, init) => { calls.push({ url, init }); return calls.length === 1 ? Response.json({ id: SOURCE, mimeType, name }) : new Response(content, { headers: { 'Content-Type': mimeType } }); },
  });
  const response = await handle(new Request('https://meeting.example/api/google/personnel?source=' + SOURCE), {});
  return { response, calls };
}

test('private personnel endpoint checks account authorization and scope before fetching source data', async () => {
  const denied = await personnelHarness({ rejectAuth: true });
  assert.equal(denied.response.status, 401); assert.equal(denied.calls.length, 0);
  const outdated = await personnelHarness({ scopes: 'https://www.googleapis.com/auth/drive.file' });
  assert.equal(outdated.response.status, 409); assert.equal(outdated.calls.length, 0);
});

test('native private personnel export preserves workbook bytes and sends server-only authorization headers', async () => {
  const { response, calls } = await personnelHarness();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('X-Personnel-Filename'), 'personnel.xlsx');
  assert.equal(response.headers.get('Content-Type'), XLSX);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array([80, 75, 3, 4]));
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /\/export\?mimeType=/);
  assert(calls.every(call => call.init.redirect === 'manual' && call.init.headers.Authorization === 'Bearer synthetic-token'));
});

test('private CSV source is downloaded as CSV while unsupported attachments are rejected', async () => {
  const csv = await personnelHarness({ mimeType: 'text/csv', name: '名冊.csv', content: '姓名,email\n測試,one@example.invalid' });
  assert.equal(csv.response.status, 200); assert.equal(csv.response.headers.get('X-Personnel-Filename'), 'personnel.csv');
  assert.match(await csv.response.text(), /one@example.invalid/);
  assert.match(csv.calls[1].url, /\?alt=media$/);
  const unsupported = await personnelHarness({ mimeType: 'application/pdf', name: '名冊.pdf' });
  assert.equal(unsupported.response.status, 400); assert.equal(unsupported.calls.length, 1);
});

function uiHarness(options = {}) {
  const nodes = new Map();
  class Element {
    constructor(tag = 'div') { this.tagName = tag; this.children = []; this.events = new Map(); this.attributes = {}; this.value = ''; this.hidden = false; this.disabled = false; this.textContent = ''; }
    set id(value) { this._id = value; nodes.set(value, this); } get id() { return this._id; }
    set innerHTML(html) { this.html = html; for (const match of html.matchAll(/id="([^"]+)"/g)) if (!nodes.has(match[1])) { const node = new Element(); node.id = match[1]; } }
    get innerHTML() { return this.html || ''; }
    setAttribute(name, value) { this.attributes[name] = value; }
    append(...children) { this.children.push(...children); }
    after(...children) { this.following = children; }
    replaceChildren(...children) { this.children = children; }
    get childNodes() { return this.children; }
    addEventListener(name, handler) { this.events.set(name, handler); }
    async click() { return this.events.get('click')?.({ target: this }); }
  }
  const document = { createElement: tag => new Element(tag), getElementById(id) { if (!nodes.has(id)) { const node = new Element(); node.id = id; } return nodes.get(id); } };
  const text = node => [node.textContent, ...node.children.map(text)].filter(Boolean).join(' ');
  const context = vm.createContext({ module: { exports: {} }, URL, Intl, Date, document, Blob, FormData, File, console, Option: class extends Element { constructor(label, value) { super('option'); this.textContent = label; this.value = value; } }, fetch: options.fetch || (async () => Response.json({ items: [] })) });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../workspace-tools.js'), 'utf8'), context);
  let signedIn = true, data = { meetingName: '測試會議', registryId: 'test_registry_123456', cloudSources: {} };
  const registered = [], notifications = [], resets = [];
  const bridge = { getData: () => structuredClone(data), busy: () => false, connection: async () => ({ signedIn, cloudReady: true }), getConnection: () => ({ signedIn, cloudReady: true }), reset() { const old = data; resets.push(old); data = { ...data, registryId: 'another_registry_123456', meetingName: '' }; return old; }, restore(value) { data = value; }, notify: value => notifications.push(value), registered: value => registered.push(value) };
  const api = context.module.exports.mount(bridge);
  return { api, nodes, registered, notifications, resets, text: id => text(nodes.get(id)), signOut() { signedIn = false; }, changeMeeting(patch) { data = { ...data, ...patch }; } };
}

test('history UI renders actual CC and file data as text, omitting unsafe folder destinations', async () => {
  const fixture = { items: [{ meetingName: '<script>會議</script>', reference: 'SC-210014', sentAt: Date.parse('2026-10-16T16:05:06Z'), status: 'sent', cc: ['one@example.invalid'], documents: [{ name: '<img>.pdf' }], materials: [{ name: '議程.pdf' }], folderUrl: 'javascript:alert(1)' }] };
  const ui = uiHarness({ fetch: async () => Response.json(fixture) });
  await ui.api.refreshHistory();
  assert.match(ui.text('archiveHistoryList'), /one@example.invalid/);
  assert.match(ui.text('archiveHistoryList'), /SC-210014/);
  assert.match(ui.text('archiveHistoryList'), /議程.pdf/);
  const article = ui.nodes.get('archiveHistoryList').children[0];
  assert.equal(article.children.filter(child => child.tagName === 'a').length, 0);
  assert.equal(article.children[0].textContent, '<script>會議</script>');
});

test('history UI removes previous owner metadata when the connection is signed out', async () => {
  const ui = uiHarness({ fetch: async () => Response.json({ items: [{ meetingName: '私有會議', status: 'sent', cc: ['private@example.invalid'] }] }) });
  await ui.api.refreshHistory(); assert.match(ui.text('archiveHistoryList'), /private@example.invalid/);
  ui.signOut(); await ui.api.refreshHistory();
  assert.doesNotMatch(ui.text('archiveHistoryList'), /私有會議|private@example.invalid/);
});

test('clear action waits for a pending registration so it cannot reset into another meeting', async () => {
  let resolve;
  const pending = new Promise(r => { resolve = r; });
  const ui = uiHarness({ fetch: () => pending });
  const request = ui.nodes.get('registerMeetingNumber').click();
  await Promise.resolve();
  await ui.nodes.get('clearCurrentTemplate').click();
  resolve(Response.json({ registered: true, reference: 'SC-210014', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/test_sheet/edit' }));
  await request;
  assert.equal(ui.resets.length, 0, 'Clear must wait for the pending registration.');
  assert.match(ui.notifications.join(' '), /字號正在登記/);
  assert.equal(ui.registered.length, 1);
});

test('late registration response cannot overwrite a form edited while Google is responding', async () => {
  let resolve;
  const pending = new Promise(r => { resolve = r; });
  const ui = uiHarness({ fetch: () => pending });
  const request = ui.nodes.get('registerMeetingNumber').click();
  await Promise.resolve();
  ui.changeMeeting({ meetingName: '變更後會議', registryId: 'new_registry_id_123456' });
  resolve(Response.json({ registered: true, reference: 'SC-210014', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/test_sheet/edit' }));
  await request;
  assert.equal(ui.registered.length, 0);
  assert.match(ui.text('registryStatus'), /未覆寫目前內容/);
  assert.equal(ui.nodes.get('registryResult').children[0].href, 'https://docs.google.com/spreadsheets/d/test_sheet/edit');
});


test('history wording separates confirmed empty CC, pending file recovery, missing IDs and an unfinished new archive',()=>{
  const pending=workspace.historyLabels({cc:[],ccKnown:true,fileListState:'pending',fileListNotice:'Google Drive 拒絕存取（HTTP 403）',documents:[],materials:[],subject:'實際寄件主旨'});
  assert.equal(pending.cc,'無');assert.equal(pending.title,'實際寄件主旨');assert.match(pending.message,/拒絕存取/);assert.doesNotMatch(pending.message,/未保存/);
  assert.match(workspace.historyLabels({cc:[],ccKnown:false,fileListState:'missing_ids'}).message,/未保存可核對/);
  assert.match(workspace.historyLabels({cc:[],ccKnown:true,fileListState:'not_archived'}).message,/尚未完成歸檔/);
  assert.match(workspace.historyLabels({cc:[],ccKnown:true,fileListState:'pending'}).message,/尚待還原/);
});
