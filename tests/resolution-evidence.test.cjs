const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

test('既有紀錄中的決議會帶入明確票數及修正內容，沒有重複決議原文', () => {
  const original = '壹、提案討論\n一、決議：辦理意見調查。\n貳、散會\n一、散會時間：16:05';
  const resolutions = [{ text: '辦理意見調查。', voteFor: '0', voteAgainst: '2', outcome: 'amended', amendment: '改為匿名問卷。' }];
  const result = core.attachResolutionDetails(original, resolutions);
  assert.match(result, /同意 0 人／不同意 2 人/);
  assert.match(result, /結果：修正後通過；修正內容：改為匿名問卷。/);
  assert.equal(result.split('辦理意見調查。').length, 2);
  assert.ok(result.indexOf('表決資料') < result.indexOf('貳、散會'));
  assert.equal(core.attachResolutionDetails(result, resolutions), result);
  assert.equal(original.includes('表決資料'), false);
});

test('不依票數推定結果，沒有表決輸入時不虛構紀錄', () => {
  const body = '一、決議：照原規劃辦理。';
  assert.equal(core.attachResolutionDetails(body, [{ text: '照原規劃辦理。' }]), body);
  const result = core.attachResolutionDetails(body, [{ text: '照原規劃辦理。', voteFor: '10', voteAgainst: '0', outcome: 'pending' }]);
  assert.doesNotMatch(result, /結果：|待確認/);
  assert.doesNotMatch(result, /結果：照案通過/);
});

test('每筆決議的上次會議字號會補入已有紀錄，並保留各案與原文位置', () => {
  const body = '一、決議：辦理意見調查。\n二、決議：寄送附件。\n貳、散會';
  const items = [
    { text: '辦理意見調查。', previousMeetingReference: 'SC-210013' },
    { text: '寄送附件。', previousMeetingReference: 'SC-210013' }
  ];
  const result = core.attachResolutionDetails(body, items);
  assert.equal((result.match(/上次會議字號：SC-210013/g) || []).length, 2);
  assert.match(result, /辦理意見調查。\n上次會議字號：SC-210013\n二、決議/);
  assert.match(result, /寄送附件。\n上次會議字號：SC-210013\n貳、散會/);
  assert.equal(core.attachResolutionDetails(result, items), result);
  assert.doesNotMatch(body, /上次會議字號/);
});

test('上次字號可與表決資料並存，重複匯出不會新增或留下舊字號', () => {
  const body = '一、決議：照原規劃辦理。\n貳、散會';
  const item = { text: '照原規劃辦理。', previousMeetingReference: 'SC-210009', voteFor: '2', voteAgainst: '0', outcome: 'adopted' };
  const first = core.attachResolutionDetails(body, [item]);
  assert.match(first, /表決資料：/);
  assert.match(first, /上次會議字號：SC-210009/);
  assert.equal(core.attachResolutionDetails(first, [item]), first);
  const changed = core.attachResolutionDetails(first, [{ ...item, previousMeetingReference: 'SC-210010' }]);
  assert.doesNotMatch(changed, /SC-210009/);
  assert.equal((changed.match(/上次會議字號：/g) || []).length, 1);
  assert.match(changed, /SC-210010/);
  assert.equal(core.attachResolutionDetails(body, [{ text: item.text, previousMeetingReference: '' }]), body);
});
