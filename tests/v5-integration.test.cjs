const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const readApp = () => fs.readFileSync(path.join(root, 'app.js'), 'utf8');

class Element {
  constructor(id = '') { this.id = id; this.value = ''; this.textContent = ''; this.innerHTML = ''; this.checked = false; this.disabled = false; this.hidden = false; this.style = {}; this.dataset = {}; this.listeners = new Map(); this.classes = new Set(); this.classList = { add: name => this.classes.add(name), remove: name => this.classes.delete(name), toggle: (name, flag) => flag ? this.classes.add(name) : this.classes.delete(name) }; }
  addEventListener(type, handler) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(handler); }
  async emit(type, event = {}) { event.target ||= this; event.preventDefault ||= () => {}; await Promise.all((this.listeners.get(type) || []).map(handler => handler(event))); }
  setAttribute(name, value) { this[name] = value; }
  getAttribute(name) { return this[name]; }
  removeAttribute(name) { delete this[name]; }
  append() {} remove() {} focus() {} load() {} click() {} scrollIntoView() {} showModal() {} close() {}
  insertAdjacentHTML(_position, markup) { this.innerHTML += markup; }
  closest(selector) { if (selector === '.upload-zone') return this.zone; return this.parent || null; }
  querySelector(selector) { if (selector === 'input[type="file"]') return this.input || null; this.children ||= new Map(); if (!this.children.has(selector)) this.children.set(selector, new Element()); return this.children.get(selector); }
}

function environment(saved) {
  const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match => [match[1], new Element(match[1])]));
  const fieldIds = [...html.matchAll(/\bid="([^"]+)"\s+data-field\b/g)].map(match => match[1]);
  const zones = ['rosterFile', 'materialFiles', 'mediaFile'].map(id => { const zone = id === 'materialFiles' ? nodes.get('materialDropZone') : new Element('zone-' + id); zone.input = nodes.get(id); zone.input.zone = zone; return zone; });
  nodes.get('attachmentPurpose').value = '討論資料';
  const document = new Element('document');
  document.body = new Element('body'); document.head = new Element('head'); document.title = '會議室';
  document.getElementById = id => nodes.get(id);
  document.createElement = () => new Element();
  document.querySelectorAll = selector => selector === '[data-field]' ? fieldIds.map(id => nodes.get(id)) : selector.startsWith('.upload-zone') ? zones : [];
  const calls = { network: 0, package: 0, stampOptions: null, storage: [], downloads: [] };
  const delivery = require('../delivery.js');
  const context = { document, Blob, File, Uint8Array, TextDecoder, TextEncoder, URL, Date, Math, JSON, Map, Set, Array, Number, Object, String, Promise, RegExp, Error, crypto: require('node:crypto').webcrypto,
    location: { protocol: 'https:' }, AbortController, confirm: () => true, atob: value => Buffer.from(value, 'base64').toString('binary'),
    setTimeout: () => 1, clearTimeout: () => {}, addEventListener: () => {}, scrollTo: () => {},
    localStorage: { getItem: () => saved ? JSON.stringify(saved) : null, setItem: (_key, value) => calls.storage.push(value) },
    MeetingFormChoices: require('../form-choices.js'), MeetingRegulations: require('../regulations-data.js'), MeetingPersonnel: require('../personnel.js'), MeetingPersonnelImport: require('../personnel-import.js'), MeetingPersonnelDirectory: [], MeetingCore: require('../core.js'), MeetingMaterials: require('../materials.js'),
    MeetingDocuments: { styles: '', types: [{ id: 'notice', label: '會議通知', stage: '會前' }], render: () => '<p>preview</p>' },
    MeetingTemplateRules: require('../template-rules.js'), MeetingTemplateReferences: {},
    MeetingSpeech: { supported: true }, MeetingNativeDocx: { available: () => true },
    MeetingDelivery: { ...delivery, buildPackage: async (...args) => { calls.package++; return delivery.buildPackage(...args); } },
    MeetingStamps: { ...require('../stamps.js'), mount: (_node, options) => { calls.stampOptions = options; return { setValue: () => {} }; } },
    fetch: () => { calls.network++; throw new Error('Meeting data must remain local'); }
  };
  context.window = context; context.globalThis = context;
  const source = readApp();
  const end = source.lastIndexOf('  init().catch(');
  assert.ok(end > 0);
  const exposed = source.slice(0, end) + '  globalThis.__app = { init, blank, sanitize, snapshot, documentData, setProject, addMaterials, renderAll, renderDeliveryContacts, renderDeliveryPreview, fieldChanged, importRoster, syncFromMinutes, invalidateCompletion, allParticipants, get state(){return state;} };\n})();';
  vm.runInContext(exposed, vm.createContext(context));
  return { api: context.__app, context, nodes, zones, calls };
}

async function started(input) {
  const env = environment(input); await env.api.init(); return env;
}

function draft() { return { schema: 'meeting-studio', version: 1, meetingName: '附件及寄送整合測試', date: '2026/10/15', time: '14:30', participants: [{ name: '王小華', unit: '學權組', category: 'present', email: 'wang@example.test' }], deliveryContacts: [], attachments: [], meetingCompleted: true }; }

test('startup binds every referenced static control and restoring a completed draft never dispatches data', async () => {
  const input = { ...draft(), deliveryContacts: [{ name: '王小華', unit: '學權組', category: 'present', email: 'new@example.test' }], mailTo: 'extra@example.test', mailSubject: '已儲存主旨', mailBody: '已儲存內容' };
  const env = await started(input);
  assert.equal(env.nodes.get('app').inert, false);
  assert.equal(env.api.state.meetingCompleted, true);
  assert.equal(env.api.allParticipants()[0].email, 'new@example.test');
  assert.equal(env.nodes.get('mailSubject').value, '已儲存主旨');
  assert.equal(env.nodes.get('deliverySubject').textContent, '已儲存主旨');
  assert.match(env.nodes.get('deliveryCc').textContent, /new@example\.test/);
  assert.equal(env.calls.package, 0); assert.equal(env.calls.network, 0);
  assert.match(env.nodes.get('deliveryStatus').textContent, /尚未上傳或寄出/);
});

test('restoration preserves contact emails, attachment exclusions and completion without shared snapshot objects', async () => {
  const env = await started({ ...draft(), deliveryContacts: [{ name: '王小華', unit: '學權組', category: 'present', email: 'saved@example.test' }], attachments: [{ name: '未保留原檔.txt', type: 'text/plain', size: 4, purpose: '說明', selectedForMail: false }] });
  assert.equal(env.api.state.participants[0].email, 'wang@example.test');
  assert.equal(env.api.state.attachments[0].selectedForMail, false);
  assert.equal(env.api.state.attachments[0].blob, null);
  const saved = env.api.snapshot(true);
  env.api.state.deliveryContacts[0].email = 'changed@example.test';
  env.api.state.participants[0].email = 'other@example.test';
  env.api.state.attachments[0].selectedForMail = true;
  assert.equal(saved.deliveryContacts[0].email, 'saved@example.test');
  assert.equal(saved.participants[0].email, 'wang@example.test');
  assert.equal(saved.attachments[0].selectedForMail, false);
});

test('one dropped material creates one attachment and invalidates completion', async () => {
  const env = await started(draft());
  const file = new File(['會議資料'], '資料.txt', { type: 'text/plain' });
  await env.nodes.get('materialDropZone').emit('drop', { dataTransfer: { files: [file] } });
  assert.equal(env.api.state.attachments.length, 1);
  assert.equal(env.api.state.attachments[0].name, '資料.txt');
  assert.equal(env.api.state.attachments[0].selectedForMail, true);
  assert.equal(env.api.state.meetingCompleted, false);
});

test('editing a contact refreshes recipient preview and stays local', async () => {
  const env = await started(draft());
  const input = new Element(); input.dataset.deliveryContact = '0'; input.value = 'updated@example.test';
  await env.nodes.get('deliveryContacts').emit('change', { target: input });
  assert.equal(env.api.state.deliveryContacts[0].email, 'updated@example.test');
  assert.equal(env.api.allParticipants()[0].email, 'updated@example.test');
  assert.equal(env.nodes.get('deliveryCc').textContent, 'updated@example.test');
  assert.equal(env.api.state.meetingCompleted, false); assert.equal(env.calls.network, 0); assert.equal(env.calls.package, 0);
});

test('missing selected originals block preparation and can be explicitly excluded', async () => {
  const env = await started({ ...draft(), attachments: [{ name: '遺失.pdf', type: 'application/pdf', size: 12, purpose: '附件', selectedForMail: true }] });
  assert.equal(env.nodes.get('downloadDelivery').disabled, true);
  assert.match(env.nodes.get('deliveryChecks').innerHTML, /原檔遺失/);
  const list = env.nodes.get('attachmentList').innerHTML;
  const selectionControl = list.match(/<input\b[^>]*data-material-select=[^>]+>/)[0];
  assert.doesNotMatch(selectionControl, /\bdisabled\b/, 'Missing originals must still be excludable through the visible checkbox');
  assert.match(list, /data-download-file="[^"]+" disabled/);
  const checkbox = new Element(); checkbox.dataset.materialSelect = env.api.state.attachments[0].id; checkbox.checked = false;
  await env.nodes.get('attachmentList').emit('change', { target: checkbox });
  assert.equal(env.api.state.attachments[0].selectedForMail, false);
  assert.equal(env.nodes.get('downloadDelivery').disabled, false);
  assert.equal(env.api.state.meetingCompleted, false);
});

test('舊草稿的簽章圖片可隨備份保存，六寶匯出與預覽一律略過', async () => {
  const image = require('./native-docx-fixtures.cjs').PNG;
  const env = await started({ ...draft(), stamps: [{ role: 'chair', documents: ['minutes'], dataUrl: image }] });
  assert.equal(env.calls.stampOptions, null);
  assert.equal(env.api.snapshot(true).stamps[0].dataUrl, image);
  assert.equal(env.api.documentData().stamps.length, 0);
});

test('document-affecting controls reset the completed flag including generated content', async () => {
  const cases = [
    ['minutesReviewed', async env => { env.nodes.get('minutesReviewed').checked = true; await env.nodes.get('minutesReviewed').emit('change'); }],
    ['firstProposal', env => env.nodes.get('firstProposal').emit('click')],
    ['addResolution', env => env.nodes.get('addResolution').emit('click')],
    ['roster removal', env => { const button = new Element(); button.dataset.removePerson = '0'; button.closest = () => button; return env.nodes.get('rosterRows').emit('click', { target: button }); }],
    ['roster category', env => { const input = new Element(); input.dataset.rosterIndex = '0'; input.value = 'copy'; return env.nodes.get('rosterRows').emit('change', { target: input }); }]
  ];
  for (const [label, action] of cases) {
    const env = await started(draft()); await action(env);
    assert.equal(env.api.state.meetingCompleted, false, label + ' must invalidate a previously completed package');
  }
});

test('generated DOCX parts and completion fingerprints remain stable across a ZIP timestamp boundary', async () => {
  const JSZip = require('../vendor/jszip.min.js');
  const fixtures = require('./native-docx-fixtures.cjs');
  const { api } = fixtures.environment(), input = fixtures.sample();
  input.stamps = [{ id: 'procedure', role: 'procedure', name: '程序主委印章', dataUrl: fixtures.PNG, enabled: true, documents: ['proposal'], widthMm: 18, xMm: 0, yMm: 0 }];
  const blob = await api.generate('proposal', input);
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const expected = new Date('2026-01-01T00:00:00Z').getTime();
  for (const name of ['word/document.xml', 'word/_rels/document.xml.rels', '[Content_Types].xml']) assert.equal(zip.file(name).date.getTime(), expected, name);
  const headers = Object.keys(zip.files).filter(name => /^word\/header\d+\.xml$/.test(name));
  assert.ok(headers.length > 0);
  for (const name of headers) {
    const xml = await zip.file(name).async('string');
    if (xml.includes(input.headerTitle)) assert.equal(zip.file(name).date.getTime(), expected, name);
  }
  input.participants = [{ name: '測試收件人', category: 'present', email: 'one@example.test' }]; input.attachments = [];
  const delivery = require('../delivery.js');
  const options = { docxGenerator: api, JSZip, completed: true };
  const first = await delivery.buildPackage(input, options);
  await new Promise(resolve => setTimeout(resolve, 4100));
  const later = await delivery.buildPackage(input, options);
  assert.equal(later.fingerprint, first.fingerprint);
  assert.equal(later.dispatchPayload.archiveSha256, first.dispatchPayload.archiveSha256);
});
