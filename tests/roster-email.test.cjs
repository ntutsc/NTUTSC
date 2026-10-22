const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

test('CSV and TSV email header aliases retain exactly supplied addresses', () => {
  for (const header of ['電子郵件', '電子郵件信箱', '電子信箱', '郵件地址', '信箱', 'E-mail', 'Email address']) {
    const parsed = core.parseRoster('姓名,' + header + ',出席類別\n王小明, Wang+meeting@Example.edu.tw ,列席', 'csv');
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.participants[0].email, 'Wang+meeting@Example.edu.tw');
    assert.equal(parsed.participants[0].category, 'observer');
  }
  assert.equal(core.parseRoster('姓名\tE-mail\n王小明\ta@example.test', 'tsv').participants[0].email, 'a@example.test');
});

test('JSON aliases preserve addresses for later validation and do not infer missing addresses', () => {
  const people = [{ 姓名: '王一', 電子郵件: 'a@example.test' }, { name: '王二', emailAddress: 'not an address' }, { name: '王三' }];
  const result = core.parseRoster(JSON.stringify(people), 'json');
  assert.deepEqual(result.errors, []);
  assert.equal(result.participants[0].email, 'a@example.test');
  assert.equal(result.participants[1].email, 'not an address');
  assert.equal(Object.hasOwn(result.participants[2], 'email'), false);
});

test('legacy roster shape and headerless positional columns remain unchanged', () => {
  const result = core.parseRoster('姓名,職稱,單位,出席類別,班級,學號\n王一,主席,議會,出席,甲班,001', 'csv');
  assert.deepEqual(result.participants, [{ name: '王一', role: '主席', unit: '議會', category: 'present', className: '甲班', studentId: '001' }]);
  assert.equal(Object.hasOwn(core.parseRoster('王一,主席,議會,副本', 'csv').participants[0], 'email'), false);
});
