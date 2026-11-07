const test = require('node:test');
const assert = require('node:assert/strict');
const personnel = require('../personnel.js');

test('directory keeps explicit public IDs and imports only the supported personnel fields', () => {
  const result = personnel.normalizeDirectory({ entries: [{ id: 'member-001', 姓名: '測試人員', 職稱: '議員', 單位: '測試單位', 班級: '測試班級', 學號: '0012', 電子郵件: 'sample@example.invalid', 電話: 'do-not-import', 地址: 'do-not-import' }] });
  assert.equal(result[0].id, 'member-001'); assert.equal(result[0].name, '測試人員'); assert.equal(result[0].studentId, '0012');
  assert.equal(result[0].className, '測試班級'); assert.equal(result[0].email, 'sample@example.invalid');
  assert.equal('電話' in result[0], false); assert.equal('地址' in result[0], false);
  assert.throws(() => personnel.normalizeDirectory([{ id: 'bad" onclick="x', name: '測試' }]), /識別碼/);
});

test('deduplication uses source IDs and preserves all positions without conflating same-name people', () => {
  const records = [{ name: '同名', studentId: '001', role: '議員', unit: '甲' }, { name: '同名', studentId: '001', role: '委員', unit: '乙' }, { name: '同名', studentId: '002', role: '議員', unit: '甲' }];
  const result = personnel.normalizeDirectory(records);
  assert.equal(result.length, 2); assert.deepEqual(result[0].positions, [{ role: '議員', unit: '甲' }, { role: '委員', unit: '乙' }]);
  assert.notEqual(result[0].id, result[1].id);
  assert.equal(result[0].id, personnel.normalizeDirectory([records[0]])[0].id);
  assert.equal(personnel.normalizeDirectory([{ name: '同名', email: 'SAMPLE@example.invalid' }, { name: '同名', email: 'sample@example.invalid' }]).length, 1);
});

test('limits reject whole input rather than dropping later people', () => {
  assert.throws(() => personnel.normalizeDirectory(Array.from({ length: 2001 }, (_, index) => ({ name: '測試' + index }))), /2,000.*未匯入/);
  assert.throws(() => personnel.normalizeDirectory([{ name: '' }]), /缺少姓名/);
  assert.throws(() => personnel.normalizeDirectory({ missing: [] }), /人事資料/);
});

test('enrichment retains public keys, adds private details locally and refreshes contact data', () => {
  const publicEntries = [{ id: 'public-a', name: '測試人員', role: '議員' }];
  const privateEntries = [{ id: 'private-a', name: '測試人員', role: '議員', unit: '甲', studentId: '001', email: 'old@example.invalid' }];
  const combined = personnel.mergeDirectory(publicEntries, privateEntries);
  assert.equal(combined.length, 1); assert.equal(combined[0].id, 'public-a'); assert.equal(combined[0].email, 'old@example.invalid');
  const refreshed = personnel.mergeDirectory(combined, [{ id: 'public-a', name: '測試人員', role: '議員', email: 'new@example.invalid' }]);
  assert.equal(refreshed[0].email, 'new@example.invalid'); assert.equal(publicEntries[0].email, undefined);
  assert.throws(() => personnel.mergeDirectory(publicEntries, [{ id: 'public-a', name: '不同人員', role: '議員', email: 'wrong@example.invalid' }]), /姓名不一致/);
  assert.equal(publicEntries[0].email, undefined);
});

test('search covers school fields and secondary positions while email stays excluded', () => {
  const directory = personnel.normalizeDirectory([{ id: 'a', name: '測試甲', role: '議員', unit: '甲組', className: '測試班級', studentId: 'school001', email: 'private@example.invalid', positions: [{ role: '召集人', unit: '乙組' }] }, { id: 'b', name: '測試乙', role: '秘書', unit: '丙組' }]);
  assert.deepEqual(new Set(personnel.units(directory)), new Set(['丙組', '乙組', '甲組', '學生議會']));
  assert.equal(personnel.filterDirectory(directory, { query: '測試 召集', unit: '乙組' })[0].id, 'a');
  assert.equal(personnel.filterDirectory(directory, { query: '測試', unit: '丙組' })[0].id, 'b');
  assert.equal(personnel.filterDirectory(directory, { query: 'school001' })[0].id, 'a');
  assert.equal(personnel.filterDirectory(directory, { query: '測試班級 school001', unit: '乙組' })[0].id, 'a');
  assert.equal(personnel.filterDirectory(directory, { query: 'private@example.invalid' }).length, 0);
});

test('selected personnel keep categories and school/contact data while unrelated roster remains untouched', () => {
  const manual = { name: '手動人員', unit: '甲', role: '代表', category: 'observer' };
  const existing = [manual, { name: '原勾選', directoryId: 'old-id', directorySource: 'personnel', category: 'present' }];
  const selected = [{ id: 'new-id', directoryId: 'new-id', name: '新勾選', category: 'copy', email: 'sample@example.invalid', studentId: '001' }];
  const merged = personnel.mergeSelection(existing, selected);
  assert.equal(merged.length, 2); assert.deepEqual(merged[0], manual); assert.equal(merged[1].category, 'copy');
  assert.equal(merged[1].email, 'sample@example.invalid'); assert.equal(merged[1].directorySource, 'personnel');
  assert.deepEqual(personnel.mergeSelection(merged, []), [manual]); assert.equal(existing.length, 2);
});

test('manual duplicate stays manual after enrichment so later unchecking never deletes it', () => {
  const source = [{ name: '已有匯入', unit: '甲', role: '議員', category: 'observer', studentId: '001' }];
  const result = personnel.mergeSelection(source, [{ id: 'x', name: '已有匯入', unit: '甲', role: '議員', category: 'present', studentId: '001', email: 'sample@example.invalid' }]);
  assert.equal(result.length, 1); assert.equal(result[0].category, 'observer'); assert.equal(result[0].directoryId, undefined);
  assert.equal(result[0].email, 'sample@example.invalid'); assert.equal(personnel.mergeSelection(result, []).length, 1);
  assert.equal(source[0].email, undefined);
});

test('same-name people with different known school IDs remain separate during selection', () => {
  const records = [{ name: '同名人員', role: '代表', unit: '甲組', studentId: 'OLD-ID', category: 'observer' }];
  const result = personnel.mergeSelection(records, [{ id: 'new-person', name: '同名人員', role: '代表', unit: '甲組', studentId: 'NEW-ID', category: 'present' }]);
  assert.equal(result.length, 2); assert.equal(result[0].studentId, 'OLD-ID'); assert.equal(result[1].studentId, 'NEW-ID');
});

test('picker escapes names, positions and public school fields while omitting email', () => {
  const entries = personnel.normalizeDirectory([{ id: 'safe-id', name: '<img onerror="bad">', role: '<script>bad</script>', unit: '甲', className: '<b>測試班級</b>', studentId: '<svg>SCHOOL-ID</svg>', email: 'private@example.invalid' }]);
  const html = personnel.renderList(entries, [{ directoryId: 'safe-id', category: 'copy' }]);
  assert.doesNotMatch(html, /<img|<script|<b>|<svg>|private@example/); assert.match(html, /&lt;img/);
  assert.match(html, /班級：&lt;b&gt;測試班級&lt;\/b&gt;/); assert.match(html, /學號：&lt;svg&gt;SCHOOL-ID&lt;\/svg&gt;/);
  assert.match(html, /type="checkbox".* checked/); assert.doesNotMatch(html, /<option value="(?:copy|present_copy|custom)"/); assert.match(html, /aria-label=/);
  assert.doesNotMatch(html, /實到|缺席|應到/);
});

function pickerContainer() {
  class Element {
    constructor() { this.value = ''; this.checked = false; this.disabled = false; this.dataset = {}; this.html = ''; this.listeners = new Map(); this.children = new Map(); }
    set innerHTML(value) { this.html = value; }
    get innerHTML() { return this.html; }
    querySelector(selector) { if (!this.children.has(selector)) this.children.set(selector, new Element()); return this.children.get(selector); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    removeEventListener(type) { this.listeners.delete(type); }
    emit(type, target) { this.listeners.get(type)({ target }); }
    contains() { return true; }
    focus() { this.focused = true; }
    replaceChildren() { this.children.clear(); this.html = ''; }
  }
  return new Element();
}

test('picker bulk controls affect visible results only and category changes preserve other selections', () => {
  const container = pickerContainer(), changes = [];
  const directory = [{ id: 'a', name: 'Alpha', role: '議員' }, { id: 'b', name: 'Beta', role: '議員' }, { id: 'c', name: 'Gamma', role: '秘書' }];
  const picker = personnel.mount(container, { directory, selected: [{ directoryId: 'c', category: 'copy' }], onChange: selected => changes.push(selected) });
  assert.equal(changes.length, 0); assert.equal(picker.getSelected()[0].category, 'copy');
  const search = container.querySelector('input[type="search"]'), visible = container.querySelector('[data-personnel-visible]');
  search.value = 'Alpha'; container.emit('input', search);
  visible.checked = true; container.emit('change', visible);
  assert.deepEqual(picker.getSelected().map(item => item.directoryId), ['c', 'a']);
  const category = { dataset: { personnelCategory: 'a' }, value: 'observer' };
  container.emit('change', category);
  assert.equal(picker.getSelected().find(item => item.id === 'a').category, 'observer');
  assert.equal(picker.getSelected().find(item => item.id === 'c').category, 'copy');
  visible.checked = false; container.emit('change', visible);
  assert.deepEqual(picker.getSelected().map(item => item.id), ['c']);
  assert.equal(changes.length, 3);
  assert.match(container.querySelector('.personnel-summary').textContent, /顯示 1／3 人.*已勾選 1 人/);
});

test('restoring and enriching a picker are silent and defensive; invalid replacement leaves prior directory intact', () => {
  const container = pickerContainer(); let changeCount = 0;
  const picker = personnel.mount(container, { directory: [{ id: 'a', name: 'Alpha', role: '議員' }], onChange: () => changeCount++ });
  picker.setSelected([{ directoryId: 'a', category: 'observer' }]);
  picker.setDirectory([{ id: 'a', name: 'Alpha', role: '議員', email: 'sample@example.invalid' }]);
  assert.equal(changeCount, 0); assert.equal(picker.getSelected()[0].category, 'observer'); assert.equal(picker.getSelected()[0].email, 'sample@example.invalid');
  picker.getSelected()[0].email = 'changed@example.invalid'; picker.getDirectory()[0].name = 'changed';
  assert.equal(picker.getSelected()[0].email, 'sample@example.invalid'); assert.equal(picker.getDirectory()[0].name, 'Alpha');
  assert.throws(() => picker.setDirectory(Array.from({ length: 2001 }, () => ({ name: 'Over limit' }))), /2,000/);
  assert.equal(picker.getDirectory().length, 1);
  picker.destroy(); assert.equal(container.listeners.size, 0); assert.equal(container.innerHTML, '');
});
