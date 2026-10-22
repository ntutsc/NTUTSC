const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

class Element {
  constructor(id = '') { this.id = id; this.value = ''; this.textContent = ''; this.innerHTML = ''; this.checked = false; this.disabled = false; this.hidden = false; this.style = {}; this.dataset = {}; this.listeners = new Map(); this.classes = new Set(); this.classList = { add: name => this.classes.add(name), remove: name => this.classes.delete(name), toggle: (name, flag) => flag ? this.classes.add(name) : this.classes.delete(name) }; }
  addEventListener(type, handler) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(handler); }
  removeEventListener(type, handler) { this.listeners.set(type, (this.listeners.get(type) || []).filter(item => item !== handler)); }
  async emit(type, event = {}) { event.target ||= this; event.preventDefault ||= () => {}; await Promise.all((this.listeners.get(type) || []).map(handler => handler(event))); }
  setAttribute(name, value) { this[name] = value; } getAttribute(name) { return this[name]; } removeAttribute(name) { delete this[name]; }
  append() {} remove() {} focus() {} load() {} click() {} scrollIntoView() {} showModal() {} close() {} replaceChildren() {}
  insertAdjacentHTML(_position, markup) { this.innerHTML += markup; }
  closest(selector) { if (selector === '.upload-zone') return this.zone; return this.parent || null; }
  querySelector(selector) { if (selector === 'input[type="file"]') return this.input || null; this.children ||= new Map(); if (!this.children.has(selector)) this.children.set(selector, new Element()); return this.children.get(selector); }
  contains() { return true; }
}

async function started(saved, options = {}) {
  const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match => [match[1], new Element(match[1])]));
  const fields = [...html.matchAll(/\bid="([^"]+)"\s+data-field\b/g)].map(match => match[1]);
  const zones = ['rosterFile', 'materialFiles', 'mediaFile'].map(id => { const zone = id === 'materialFiles' ? nodes.get('materialDropZone') : new Element('zone-' + id); zone.input = nodes.get(id); zone.input.zone = zone; return zone; });
  nodes.get('attachmentPurpose').value = '討論資料';
  const document = new Element('document'); document.body = new Element('body'); document.head = new Element('head'); document.title = '會議室';
  document.getElementById = id => nodes.get(id); document.createElement = () => new Element();
  document.querySelectorAll = selector => selector === '[data-field]' ? fields.map(id => nodes.get(id)) : selector.startsWith('.upload-zone') ? zones : [];
  const calls = { network: 0, package: 0, storage: [], timers: [] };
  const context = { document, Blob, File, Uint8Array, TextDecoder, TextEncoder, URL, Date, Math, JSON, Map, Set, Array, Number, Object, String, Promise, RegExp, Error, crypto: require('node:crypto').webcrypto,
    location: { protocol: 'https:' }, AbortController, confirm: () => true, atob: value => Buffer.from(value, 'base64').toString('binary'), setTimeout: (fn, delay) => { calls.timers.push({fn,delay}); return calls.timers.length; }, clearTimeout: () => {}, addEventListener: () => {}, scrollTo: () => {},
    localStorage: { getItem: () => saved ? JSON.stringify(saved) : null, setItem: (_key, value) => calls.storage.push(value) },
    MeetingFormChoices: require('../form-choices.js'), MeetingRegulations: require('../regulations-data.js'), MeetingPersonnel: require('../personnel.js'), MeetingPersonnelImport: require('../personnel-import.js'), MeetingCore: require('../core.js'), MeetingMaterials: require('../materials.js'),
    MeetingCloudSources: { ...require('../cloud-sources.js'), ...options.cloud },
    MeetingDocuments: { styles: '', types: [{ id: 'notice', label: '會議通知', stage: '會前' }], render: () => '<p>preview</p>' }, MeetingTemplateRules: require('../template-rules.js'), MeetingTemplateReferences: {},
    MeetingSpeech: { supported: true }, MeetingNativeDocx: { available: () => true },
    MeetingDelivery: { ...require('../delivery.js'), buildPackage: async () => { calls.package++; throw new Error('Automatic dispatch is not part of initialization'); } },
    MeetingStamps: { ...require('../stamps.js'), mount: () => ({ setValue: () => {} }) }, fetch: () => { calls.network++; throw new Error('Private personnel data must remain in the browser'); }
  };
  context.window = context; context.globalThis = context;
  const sandbox = vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'personnel-data.js'), 'utf8'), sandbox);
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8'), end = source.lastIndexOf('  init().catch(');
  assert.ok(end > 0);
  vm.runInContext(source.slice(0, end) + '  globalThis.__app = {init,blank,sanitize,snapshot,setProject,personnelChanged,selectedPersonnel,importPersonnel,allParticipants,connectCloudSource,refreshCloudSource,disconnectCloudSource,applyCloudPersonnel,autoRefreshCloudSources,applyCloudNumber,get state(){return state;}};\n})();', sandbox);
  await context.__app.init();
  return { api: context.__app, context, nodes, calls };
}

const selected = (env, indexes, category = 'present') => indexes.map(index => ({ ...env.api.state.personnelDirectory[index], directoryId: env.api.state.personnelDirectory[index].id, directorySource: 'personnel', category }));
const privateEntries = env => env.api.state.personnelDirectory.map((person, index) => ({ id: person.id, name: person.name, role: person.role, unit: '測試單位' + index, className: '測試班級' + index, studentId: 'SYNTHETIC-STUDENT-' + index, email: 'sample' + index + '@example.test' }));
const privateFile = entries => new File([JSON.stringify({ schema: 'meeting-personnel', entries })], '測試私有名冊.json', { type: 'application/json' });

test('v7 starts with public names, roles and school fields but no email or inferred attendance', async () => {
  const env = await started();
  assert.equal(env.context.MeetingPersonnelDirectory.length, 32);
  env.context.MeetingPersonnelDirectory.forEach(person => assert.deepEqual(Object.keys(person).sort(), ['className', 'id', 'name', 'role', 'studentId', 'unit']));
  assert.ok(env.api.state.personnelDirectory.every(person => person.className && person.studentId && person.email === ''));
  assert.equal(env.api.state.personnelDirectory.length, 32); assert.equal(env.api.state.participants.length, 0); assert.equal(env.api.state.personnelSelection.length, 0);
  assert.equal(env.api.state.attendanceCount, ''); assert.equal(env.api.state.actualAttendees, '');
  assert.match(env.nodes.get('personnelStatus').textContent, /32 位姓名、職稱、班級與學號/); assert.doesNotMatch(env.nodes.get('personnelStatus').textContent, /已補充/); assert.equal(env.calls.network, 0); assert.equal(env.calls.package, 0);
  assert.match(html, /id="archiveSender"[^>]*value="ntut_sc@mail\.ntut\.edu\.tw"[^>]*readonly/);
});

test('selecting two people and clearing them preserves a manually added unrelated participant', async () => {
  const env = await started();
  env.api.state.participants.push({ name: '手動測試人員', role: '來賓', unit: '測試', category: 'observer' });
  env.api.state.meetingCompleted = true;
  env.api.personnelChanged(selected(env, [0, 1]));
  assert.equal(env.api.state.participants.length, 3); assert.equal(env.api.state.personnelSelection.length, 2); assert.equal(env.api.state.meetingCompleted, false);
  const ids = selected(env, [0, 1]).map(item => item.directoryId);
  assert.deepEqual(plain(env.api.state.personnelSelection.map(item => item.directoryId)), ids);
  env.api.personnelChanged([]);
  assert.equal(env.api.state.participants.length, 1); assert.equal(env.api.state.participants[0].name, '手動測試人員');
  assert.equal(env.api.state.personnelSelection.length, 0); assert.equal(env.calls.network, 0);
});

test('restoring an earlier public-only draft fills selected school fields and preserves local edits', async () => {
  const env = await started(); env.api.personnelChanged(selected(env, [0, 1]));
  const original = env.api.state.personnelDirectory.slice(0, 2).map(person => ({ className: person.className, studentId: person.studentId }));
  const backup = env.api.snapshot(true);
  for (const person of backup.personnelDirectory) { person.className = ''; person.studentId = ''; }
  for (const person of backup.participants) { person.className = ''; person.studentId = ''; }
  backup.participants[1].className = '本機修訂班級'; backup.participants[1].studentId = 'LOCAL-STUDENT-ID';
  backup.participants[0].email = 'local-only@example.test';
  backup.participants.push({ name: '另外手動人員', role: '來賓', category: 'observer', className: '', studentId: '' });
  backup.meetingCompleted = true;
  const restored = await started(backup);
  assert.equal(restored.api.state.participants[0].className, original[0].className);
  assert.equal(restored.api.state.participants[0].studentId, original[0].studentId);
  assert.equal(restored.api.state.participants[0].email, 'local-only@example.test');
  assert.equal(restored.api.state.participants[1].className, '本機修訂班級');
  assert.equal(restored.api.state.participants[1].studentId, 'LOCAL-STUDENT-ID');
  assert.equal(restored.api.state.participants[2].studentId, '');
  assert.equal(restored.api.state.meetingCompleted, true);
  assert.equal(restored.calls.network, 0); assert.equal(restored.calls.package, 0);
});

test('a selected manual duplicate remains independently selected and survives unchecking', async () => {
  const env = await started(), person = env.api.state.personnelDirectory[0];
  env.api.state.participants.push({ name: person.name, role: person.role, unit: '', category: 'observer' });
  env.api.personnelChanged(selected(env, [0]));
  assert.equal(env.api.state.participants.length, 1); assert.equal(env.api.state.participants[0].directoryId, undefined);
  assert.equal(env.api.state.personnelSelection[0].directoryId, person.id);
  env.api.personnelChanged([]);
  assert.equal(env.api.state.participants.length, 1); assert.equal(env.api.state.participants[0].category, 'observer');
});

test('roster category changes round-trip through directory selection and backup without dispatch', async () => {
  const env = await started(); env.api.personnelChanged(selected(env, [0, 1]));
  const category = new Element(); category.dataset.rosterIndex = '0'; category.value = 'copy';
  await env.nodes.get('rosterRows').emit('change', { target: category });
  assert.equal(env.api.state.personnelSelection[0].category, 'copy'); assert.equal(env.api.selectedPersonnel()[0].category, 'copy');
  env.api.state.meetingCompleted = true;
  const backup = env.api.snapshot(true), restored = await started(backup);
  assert.equal(restored.api.state.participants[0].category, 'copy'); assert.equal(restored.api.state.personnelSelection[0].category, 'copy');
  assert.equal(restored.api.state.participants[0].directoryId, backup.participants[0].directoryId);
  assert.equal(restored.api.state.meetingCompleted, true); assert.equal(restored.calls.package, 0); assert.equal(restored.calls.network, 0);
  backup.personnelSelection[0].category = 'observer'; assert.equal(restored.api.state.personnelSelection[0].category, 'copy');
});

test('local private JSON enriches all 32 public IDs and refreshes already-selected roster and contacts', async () => {
  const env = await started(); env.api.personnelChanged(selected(env, [0, 1], 'observer'));
  const ids = env.api.state.personnelDirectory.map(person => person.id);
  await env.api.importPersonnel(privateFile(privateEntries(env)));
  assert.equal(env.api.state.personnelDirectory.length, 32); assert.deepEqual(plain(env.api.state.personnelDirectory.map(person => person.id)), ids);
  assert.equal(env.api.state.participants.length, 2); assert.equal(env.api.state.participants[0].category, 'observer');
  assert.equal(env.api.state.participants[0].studentId, 'SYNTHETIC-STUDENT-0'); assert.equal(env.api.state.participants[0].email, 'sample0@example.test');
  assert.match(env.nodes.get('deliveryContacts').innerHTML, /sample0@example\.test/); assert.match(env.nodes.get('personnelStatus').textContent, /32 位聯絡信箱/);
  assert.equal(env.calls.network, 0); assert.equal(env.calls.package, 0);
  const snapshot = env.api.snapshot(true); env.api.state.personnelDirectory[0].email = 'modified@example.test'; assert.equal(snapshot.personnelDirectory[0].email, 'sample0@example.test');
});

test('private enrichment updates a manual duplicate while preserving its provenance and existing school fields', async () => {
  const env = await started(), person = env.api.state.personnelDirectory[0];
  env.api.state.participants.push({ name: person.name, role: person.role, unit: '', category: 'observer' });
  env.api.personnelChanged(selected(env, [0]));
  const input = new Element(); input.dataset.deliveryContact = '0'; input.value = 'manual-duplicate@example.test';
  await env.nodes.get('deliveryContacts').emit('change', { target: input });
  await env.api.importPersonnel(privateFile(privateEntries(env)));
  assert.equal(env.api.state.participants.length, 1); assert.equal(env.api.state.participants[0].directoryId, undefined);
  assert.equal(env.api.state.participants[0].unit, person.unit); assert.equal(env.api.state.participants[0].studentId, person.studentId);
  assert.equal(env.api.state.participants[0].className, person.className);
  assert.equal(env.api.state.participants[0].email, 'sample0@example.test'); assert.equal(env.api.state.participants[0].category, 'observer');
  assert.equal(env.api.state.deliveryContacts[0].unit, person.unit); assert.equal(env.api.state.deliveryContacts[0].directoryId, '');
  assert.equal(env.api.allParticipants()[0].email, 'manual-duplicate@example.test');
  env.api.personnelChanged([]);
  assert.equal(env.api.state.participants.length, 1); assert.equal(env.api.state.participants[0].studentId, person.studentId);
  assert.equal(env.api.state.participants[0].directorySource, undefined); assert.equal(env.api.allParticipants()[0].email, 'manual-duplicate@example.test'); assert.equal(env.calls.network, 0);
});

test('manual recipient override stays bound to the directory ID when local enrichment changes the unit', async () => {
  const env = await started(); env.api.personnelChanged(selected(env, [0]));
  const input = new Element(); input.dataset.deliveryContact = '0'; input.value = 'manual@example.test';
  await env.nodes.get('deliveryContacts').emit('change', { target: input });
  const id = env.api.state.personnelSelection[0].directoryId;
  assert.equal(env.api.state.deliveryContacts[0].directoryId, id);
  await env.api.importPersonnel(privateFile(privateEntries(env)));
  assert.equal(env.api.allParticipants()[0].unit, '測試單位0'); assert.equal(env.api.allParticipants()[0].email, 'manual@example.test');
  const backup = env.api.snapshot(true), restored = await started(backup);
  assert.equal(restored.api.state.deliveryContacts[0].directoryId, id); assert.equal(restored.api.allParticipants()[0].email, 'manual@example.test');
});

test('editing a recipient after a category change updates its existing directory override', async () => {
  const env = await started(); env.api.personnelChanged(selected(env, [0]));
  const input = new Element(); input.dataset.deliveryContact = '0'; input.value = 'first@example.test'; await env.nodes.get('deliveryContacts').emit('change', { target: input });
  const category = new Element(); category.dataset.rosterIndex = '0'; category.value = 'copy'; await env.nodes.get('rosterRows').emit('change', { target: category });
  input.value = 'second@example.test'; await env.nodes.get('deliveryContacts').emit('change', { target: input });
  assert.equal(env.api.allParticipants()[0].email, 'second@example.test'); assert.equal(env.api.state.deliveryContacts.length, 1);
});

test('a new meeting keeps this browser private directory while clearing previous selections, roster and recipients', async () => {
  const env = await started(); await env.api.importPersonnel(privateFile(privateEntries(env))); env.api.personnelChanged(selected(env, [0, 1]));
  const input = new Element(); input.dataset.deliveryContact = '0'; input.value = 'override@example.test'; await env.nodes.get('deliveryContacts').emit('change', { target: input });
  env.api.state.meetingName = '前次會議'; await env.nodes.get('newProject').emit('click');
  assert.equal(env.api.state.personnelDirectory.length, 32); assert.equal(env.api.state.personnelDirectory[0].email, 'sample0@example.test');
  assert.equal(env.api.state.meetingName, ''); assert.equal(env.api.state.personnelSelection.length, 0); assert.equal(env.api.state.participants.length, 0); assert.equal(env.api.state.deliveryContacts.length, 0);
  assert.equal(env.calls.package, 0); assert.equal(env.calls.network, 0);
});

const cloudUrl = kind => 'https://data.example.test/' + kind + '.json';
const numberEntry = reference => ({ reference, meetingName: '雲端測試會議', issueNumber: '完整-' + reference, status: '待核對', date: '115.10.15' });
const setCloudInputs = (env, kind, auto = false, url = cloudUrl(kind)) => {
  const prefix = kind === 'personnel' ? 'cloudPersonnel' : 'cloudNumbers';
  env.nodes.get(prefix + 'Url').value = url; env.nodes.get(prefix + 'Auto').checked = auto;
};

test('cloud personnel refresh replaces picker data, updates selected school fields and preserves manual recipients', async () => {
  let result;
  const env = await started(null, { cloud: { load: async () => result } });
  env.api.personnelChanged(selected(env, [0, 1]));
  const first = plain(env.api.state.personnelDirectory[0]), removed = plain(env.api.state.participants[1]);
  const email = new Element(); email.dataset.deliveryContact = '1'; email.value = 'retained-recipient@example.test'; await env.nodes.get('deliveryContacts').emit('change', { target: email });
  env.api.state.participants.push({ name: '手動來賓', role: '來賓', category: 'observer' });
  result = { entries: [{ ...first, role: '更新後職稱', className: '更新後班級' }, { id: 'cloud-new', name: '雲端新增', role: '代表', studentId: 'NEW-CLOUD-ID' }], warnings: [] };
  env.api.state.meetingCompleted = true; setCloudInputs(env, 'personnel'); await env.api.connectCloudSource('personnel', true);
  assert.equal(env.api.state.personnelDirectory.length, 2); assert.equal(env.api.state.participants[0].className, '更新後班級');
  assert.equal(env.api.state.participants[0].role, '更新後職稱'); assert.equal(env.api.state.meetingCompleted, false);
  const retained = env.api.state.participants.find(person => person.name === removed.name);
  assert.equal(retained.directoryId, undefined); assert.equal(retained.directorySource, undefined);
  assert.equal(env.api.allParticipants().find(person => person.name === removed.name).email, 'retained-recipient@example.test');
  env.api.personnelChanged(selected(env, [0, 1]));
  assert.equal(env.api.state.participants.length, 4); assert.ok(env.api.state.participants.some(person => person.name === removed.name));
  assert.equal(env.calls.network, 0); assert.equal(env.calls.package, 0);
  const restored = await started(env.api.snapshot(true));
  assert.equal(restored.api.state.personnelDirectory.length, 2, 'Cloud deletions must not return from the built-in roster');
});

test('failed number-source changes preserve prior data but cannot apply it as the new source', async () => {
  let fail = false;
  const env = await started(null, { cloud: { load: async () => { if (fail) throw Error('測試讀取失敗'); return { entries: [numberEntry('SYN-001')], warnings: [] }; } } });
  env.api.state.reference = '正在編輯的字號'; env.api.state.issueNumber = '正在編輯的完整字號';
  setCloudInputs(env, 'numbers'); await env.api.connectCloudSource('numbers', true);
  assert.equal(env.api.state.reference, '正在編輯的字號');
  env.nodes.get('cloudNumberChoice').value = 'SYN-001'; await env.nodes.get('cloudNumberChoice').emit('change');
  assert.equal(env.nodes.get('cloudNumberApply').disabled, false);
  fail = true; setCloudInputs(env, 'numbers', false, 'https://data.example.test/new-numbers.json'); await env.api.connectCloudSource('numbers', true);
  assert.equal(env.api.state.cloudSources.numbers.entries[0].reference, 'SYN-001');
  assert.ok(env.api.state.cloudSources.numbers.lastUpdated); assert.match(env.nodes.get('cloudNumbersStatus').textContent, /更新失敗.*原有資料已保留/);
  assert.equal(env.nodes.get('cloudNumberApply').disabled, true); env.api.applyCloudNumber();
  assert.equal(env.api.state.reference, '正在編輯的字號'); assert.equal(env.api.state.issueNumber, '正在編輯的完整字號');
});

test('applying a selected cloud number is explicit, clears stale full numbers and never writes to the cloud', async () => {
  const env = await started(null, { cloud: { load: async () => ({ entries: [{ ...numberEntry('SYN-002'), issueNumber: '' }], warnings: [] }) } });
  env.api.state.issueNumber = '舊完整字號'; env.api.state.meetingName = '保持會議名稱'; env.api.state.procedureConfirmed = true; env.api.state.meetingCompleted = true;
  setCloudInputs(env, 'numbers'); await env.api.connectCloudSource('numbers', true);
  assert.equal(env.api.state.meetingCompleted, true, 'Refreshing number choices must not edit the current meeting');
  env.nodes.get('cloudNumberChoice').value = 'SYN-002'; await env.nodes.get('cloudNumberApply').emit('click');
  assert.equal(env.api.state.reference, 'SYN-002'); assert.equal(env.api.state.issueNumber, ''); assert.equal(env.api.state.meetingName, '保持會議名稱');
  assert.equal(env.api.state.procedureConfirmed, false); assert.equal(env.api.state.meetingCompleted, false); assert.equal(env.calls.network, 0); assert.equal(env.calls.package, 0);
});

test('disconnecting while loading rejects an old response and retains the previous roster', async () => {
  let resolveRead;
  const env = await started(null, { cloud: { load: () => new Promise(resolve => { resolveRead = resolve; }) } });
  setCloudInputs(env, 'personnel', true);
  const pending = env.api.connectCloudSource('personnel', true); const before = plain(env.api.state.personnelDirectory);
  env.api.disconnectCloudSource('personnel');
  resolveRead({ entries: [{ id: 'late-response', name: '過期回應' }], warnings: [] }); await pending;
  assert.deepEqual(plain(env.api.state.personnelDirectory), before); assert.equal(env.api.state.cloudSources.personnel.url, ''); assert.equal(env.api.state.cloudSources.personnel.auto, false);
});

test('switching projects while loading cannot overwrite the next meeting', async () => {
  let resolveRead;
  const env = await started(null, { cloud: { load: () => new Promise(resolve => { resolveRead = resolve; }) } });
  setCloudInputs(env, 'numbers'); const pending = env.api.connectCloudSource('numbers', true);
  const next = env.api.blank(); next.meetingName = '新會議'; env.api.setProject(next);
  resolveRead({ entries: [numberEntry('LATE-001')], warnings: [] }); await pending;
  assert.equal(env.api.state.meetingName, '新會議'); assert.equal(env.api.state.cloudSources.numbers.entries.length, 0);
});

test('auto refresh only reads enabled, visible and due sources, and new meetings retain browser settings', async () => {
  const reads = [];
  const env = await started(null, { cloud: { load: async (_url, options) => { reads.push(options.kind); return { entries: [numberEntry('AUTO-001')], warnings: [] }; } } });
  setCloudInputs(env, 'numbers', true); await env.api.connectCloudSource('numbers', true); assert.equal(reads.length, 1);
  assert.ok(env.calls.timers.some(timer => timer.delay === 300000));
  env.api.autoRefreshCloudSources(false); await Promise.resolve(); assert.equal(reads.length, 1);
  env.api.state.cloudSources.numbers.lastChecked = '2020-01-01T00:00:00Z'; env.context.document.hidden = true;
  env.api.autoRefreshCloudSources(true); await Promise.resolve(); assert.equal(reads.length, 1);
  env.context.document.hidden = false; env.api.autoRefreshCloudSources(false); await Promise.resolve(); await Promise.resolve(); assert.equal(reads.length, 2);
  const backup = env.api.snapshot(true); backup.cloudSources.numbers.entries[0].reference = 'MUTATED'; assert.equal(env.api.state.cloudSources.numbers.entries[0].reference, 'AUTO-001');
  await env.nodes.get('newProject').emit('click'); assert.equal(env.api.state.cloudSources.numbers.url, cloudUrl('numbers')); assert.equal(env.api.state.cloudSources.numbers.auto, true);
  assert.equal(env.api.state.reference, ''); assert.equal(env.api.state.participants.length, 0);
});

test('cloud XLSX calls the existing Excel loader and preserves formatted text in worksheet matrices', async () => {
  let optionsRead, rowsRead;
  const env = await started(null, { cloud: { load: async (_url, options) => { const matrices = await options.parseWorkbook(new Uint8Array([80, 75])); return { entries: [{ ...numberEntry('XLSX-001'), date: matrices[0][1][1] }], warnings: [] }; } } });
  env.context.XLSX = { read(bytes, options) { optionsRead = options; assert.equal(bytes[0], 80); return { SheetNames: ['會議字號'], Sheets: { '會議字號': {} } }; }, utils: { sheet_to_json(_sheet, options) { rowsRead = options; return [['字號', '會議日期'], ['XLSX-001', '115.07.01']]; } } };
  setCloudInputs(env, 'numbers', false, 'https://data.example.test/numbers.xlsx'); await env.api.connectCloudSource('numbers', true);
  assert.equal(optionsRead.type, 'array'); assert.equal(rowsRead.header, 1); assert.equal(rowsRead.raw, false); assert.equal(rowsRead.defval, '');
  assert.equal(env.api.state.cloudSources.numbers.entries[0].date, '115.07.01');
});

test('same-name replacements with different school IDs never inherit private email or selected identity', async () => {
  const env = await started(), old = env.api.state.personnelDirectory[0];
  old.email = 'old-private@example.test'; env.api.personnelChanged(selected(env, [0]));
  env.api.applyCloudPersonnel([{ id: 'new-cohort-person', name: old.name, role: old.role, studentId: 'NEW-COHORT-STUDENT', email: '' }]);
  assert.equal(env.api.state.personnelDirectory[0].id, 'new-cohort-person'); assert.equal(env.api.state.personnelDirectory[0].email, '');
  assert.equal(env.api.state.personnelSelection.length, 0); assert.equal(env.api.state.participants[0].directoryId, undefined);
  env.api.personnelChanged(selected(env, [0])); assert.equal(env.api.state.participants.length, 2);
});
