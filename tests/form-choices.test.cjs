const test = require('node:test');
const assert = require('node:assert/strict');
const choices = require('../form-choices.js');
test('person choices use names as values and retain multiple roles without duplicate names', () => {
  const entries = [{ name: '測試甲', unit: '議會', role: '議長' }, { name: '測試甲', role: '委員' }, { name: '測試乙', role: '秘書' }];
  const options = choices.people(entries); assert.equal(options.length, 2); assert.equal(options[0].value, '測試甲'); assert.match(options[0].label, /議長.*委員/);
  assert.equal(entries[0].name, '測試甲'); assert.equal(choices.people(null).length, 0);
});
test('official committees and imported units remain distinct from ad hoc manual values', () => {
  const options = choices.committees({ committees: ['學生權益委員會', '法制委員會'] }, [{ unit: '學生議會／學權委員會' }]);
  assert.deepEqual(options.map(item => item.value), ['學生議會', '學生權益委員會', '法制委員會']);
  assert.deepEqual(choices.selection('115 特別任務小組', options), { value: '__custom__', custom: true });
  assert.deepEqual(choices.selection('法制委員會', options), { value: '法制委員會', custom: false });
  assert.deepEqual(choices.selection('', options), { value: '', custom: false });
});
test('three user-specified locations are exact and old locations remain editable custom text', () => {
  assert.deepEqual(choices.locations, ['學生活動中心三樓學生議會辦公室', '學生活動中心三樓公共空間', '學生活動中心三樓學生自治會辦公室']);
  assert.equal(choices.selection('舊會議室', choices.locations.map(value => ({value}))).custom, true);
});

test('proposal units separate multiple affiliations, preserve department paths and remove empty duplicates', () => {
  const directory = [{ unit: ' 學生議會、學生行政執行會／人文部 ' }, { unit: '學生議會' }, { unit: '學生行政執行會／人文部\n法制委員會' }, {}, null];
  assert.deepEqual(choices.units(directory), ['學生議會', '學生行政執行會／人文部', '法制委員會'].map(value => ({value, label:value})));
  assert.deepEqual(choices.units(null), []);
  assert.equal(directory[0].unit, ' 學生議會、學生行政執行會／人文部 ');
});
