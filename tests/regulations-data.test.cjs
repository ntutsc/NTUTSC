const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const data = require('../regulations-data.js');

test('reference snapshot preserves the user-provided Drive location and check date', () => {
  assert.equal(data.folderUrl, 'https://drive.google.com/drive/folders/1UjRxqWKm89T77YL52RSvGHfjN4TlzKyo?usp=drive_link');
  assert.equal(data.checkedAt, '2026-10-15');
  assert.deepEqual(data.committees, ['學生權益委員會', '法制委員會', '財務委員會', '程序委員會', '紀律委員會', '社團經費審核委員會']);
  assert.equal(data.references.length, 7);
});

test('each summarized regulation points to the observed source and labels the snapshot limits', () => {
  const sourceIds = new Map([
    ['constitution', '1jlvwJ7nhAJ1J9kpmT36dH2iff7PQj3P3'],
    ['sc1', '1I8KqRQw85HSwFAmwoLMmQOLM3axFBRzp'],
    ['sc4', '1DOzpTsmQpeNTAkglnsoEl0aPqV6WtGfF'],
    ['sc5', '1W0FzmnBHM76O0k3wzmRiR-YzSfolqNot'],
    ['sc7', '12qe3Mf6Isx1QuA-cmyDW639zbA7sN9vk'],
    ['sc10', '18WXhF_xep6Rl-PhabWj93ndbBFLSiBsg'],
    ['sc11', '1QZpFY01gx7ZbKKSb8_nGozm-u5s5s03E']
  ]);
  assert.equal(new Set(data.references.map(reference => reference.id)).size, 7);
  for (const reference of data.references) {
    const url = new URL(reference.url);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname, 'drive.google.com');
    assert.ok(url.pathname.includes('/file/d/' + sourceIds.get(reference.id)));
    assert.ok(reference.title.length > 0);
    assert.ok(reference.summary.length >= 60 && reference.summary.length <= 140);
    assert.match(reference.context, /來源PDF修訂紀錄末筆/);
    assert.match(reference.context, /非本網站認定的公布或生效日/);
    assert.match(reference.context, /非即時同步/);
    assert.match(reference.context, /最新版本及適用效力仍待確認/);
    assert.ok(!/自動判定.{0,8}(?:成會|通過)|一律.{0,8}(?:成會|通過)/.test(reference.summary));
  }
  assert.match(data.references.find(reference => reference.id === 'sc4').context, /不補造人名、票數、決議/);
  assert.match(data.references.find(reference => reference.id === 'sc7').context, /不代算成會門檻/);
});

test('browser and CommonJS expose the same immutable data with no external request side effects', () => {
  const context = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'regulations-data.js'), 'utf8'), context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.MeetingRegulations)), JSON.parse(JSON.stringify(data)));
  for (const value of [data, data.committees, data.references, ...data.references]) assert.equal(Object.isFrozen(value), true);
  for (const value of [context.MeetingRegulations, context.MeetingRegulations.committees, context.MeetingRegulations.references, ...context.MeetingRegulations.references]) assert.equal(Object.isFrozen(value), true);
});
