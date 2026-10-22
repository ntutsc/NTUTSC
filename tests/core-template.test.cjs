const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

test('template minutes contain compact agenda conclusions and no transcript appendix or metadata', () => {
  const body = core.generateTemplateMinutes({
    meetingName: '測試會議名稱不得重複於會議內容', chair: '測試主席',
    outline: '一、報告\n二、散會',
    agendaNotes: [{ title: '報告', body: '完成資料彙整\n\n下次提出進度' }], adjournTime: '下午4:5'
  }, '這段閒聊逐字稿不得直接成為紀錄正文。');
  assert.match(body, /^壹、報告\n  一、完成資料彙整\n  二、下次提出進度\n貳、散會\n  一、散會時間：16:05$/);
  assert.ok(!body.includes('\n\n'));
  for (const forbidden of ['逐字稿不得直接', '附錄', '測試會議名稱', '測試主席', '會議基本資料']) assert.ok(!body.includes(forbidden));
});

test('unknown conclusions stay blank while explicitly supplied none and omitted are preserved', () => {
  const body = core.generateTemplateMinutes({ outline: '主席致詞\n工作報告\n臨時動議\n散會', agendaNotes: [{ title: '工作報告', body: '無' }, { title: '臨時動議', body: '略' }] }, '');
  assert.equal(body, '壹、主席致詞\n貳、工作報告\n  一、無\n參、臨時動議\n  一、略\n肆、散會');
  assert.doesNotMatch(body, /待人工整理|待補|待確認/);
  assert.equal(core.generateTemplateMinutes({}, '', []), '');
});

test('independent extracted decisions stay separate and closing remains the final section', () => {
  const transcript = '主席：決議：請秘書彙整意見。\n主席：決議：下次確認預算。';
  const body = core.generateTemplateMinutes({ outline: '提案討論\n散會', adjournTime: '16:05' }, transcript);
  assert.match(body, /貳、決議摘錄\n  一、決議：請秘書彙整意見。\n  二、決議：下次確認預算。\n參、散會\n  一、散會時間：16:05$/);
  assert.deepEqual(core.extractResolutions(body, 'minutes').map(item => item.text), ['請秘書彙整意見。', '下次確認預算。']);
  assert.ok(!body.includes('\n\n'));
});

test('nested conclusions use the four requested levels and normalize legacy list markers', () => {
  const body = core.generateTemplateMinutes({ outline: '提案討論', agendaNotes: [{ title: '提案討論', body: '概述\n一、既有結論\n(一)事項\n1) 子項\n(1) 細目' }] }, '', []);
  assert.equal(body, '壹、提案討論\n  一、概述\n  二、既有結論\n    (一)事項\n    (二)子項\n      1.細目');
});

test('repeated agenda titles keep the distinct conclusions for each occurrence', () => {
  const body = core.generateTemplateMinutes({
    outline: '一、工作報告\n二、工作報告\n三、散會',
    agendaNotes: [{ title: '工作報告', body: '第一單位已完成' }, { title: '工作報告', body: '第二單位仍待補件' }]
  }, '', []);
  assert.match(body, /^壹、工作報告\n  一、第一單位已完成\n貳、工作報告\n  一、第二單位仍待補件/);
  assert.equal((body.match(/第一單位已完成/g) || []).length, 1);
});

test('agenda editing creates notes only for top-level titles, never their nested subitems', () => {
  assert.deepEqual(core.agendaTitles('壹、工作報告\n一、秘書處\n(一)文書工作\n1.附件\n貳、提案討論\n一、第一案\n參、散會'), ['工作報告', '提案討論', '散會']);
  assert.deepEqual(core.agendaTitles('一、工作報告\n  1) 子項\n二、散會'), ['工作報告', '散會']);
});

test('optional voting details never invent missing counts, outcomes or amendments', () => {
  const body = '壹、提案討論\n  一、決議：保留原案。';
  const output = core.attachResolutionDetails(body, [{ text: '保留原案。', voteFor: '0', previousMeetingReference: 'SC-OLD' }]);
  assert.match(output, /表決資料：同意 0 人/); assert.match(output, /上次會議字號：SC-OLD/);
  assert.doesNotMatch(output, /不同意|結果：|修正內容：|待確認/);
});

test('a conclusion containing decision text still preserves the explicit decision for synchronization', () => {
  const body = core.generateTemplateMinutes({
    outline: '提案討論\n散會',
    agendaNotes: [{ title: '提案討論', body: '於下次會議提出報告。' }]
  }, '主席：決議：於下次會議提出報告。');
  assert.deepEqual(core.extractResolutions(body, 'minutes').map(item => item.text), ['於下次會議提出報告。']);
});

test('unconfirmed AI sections cannot promote quoted decisions until the next formal section', () => {
  const source = '壹、正式決議\n一、決議：辦理資料彙整。\n肆、待確認事項\n一、提議的內容\n主席：決議：這段尚未核對不可採用。\n二、AI 未整理的原文\n決議：另一段尚未處理原文。\n伍、正式追蹤\n一、決議：下次會議提出進度。';
  const found = core.extractResolutions(source, 'minutes');
  assert.deepEqual(found.map(item => item.text), ['辦理資料彙整。', '下次會議提出進度。']);
  assert.deepEqual(found.map(item => item.sourceLine), [2, 9]);
  assert.equal(found[1].sourceText, '一、決議：下次會議提出進度。');
  assert.deepEqual(core.extractResolutions(require('../document-paragraphs.js').plainText(source), 'minutes').map(item => item.text), ['辦理資料彙整。', '下次會議提出進度。']);
});

test('formal unresolved headings and source-only headings stay excluded without changing ordinary transcript extraction', () => {
  for (const heading of ['壹、未確認', '貳、AI 未整理的原文', '參、AI未整理原文']) {
    assert.deepEqual(core.extractResolutions(heading + '\n主席：決議：這是引述原文。'), []);
  }
  assert.deepEqual(core.extractResolutions('決議：\n肆、待確認事項\n主席：決議：這段尚未定案。'), []);
  assert.deepEqual(core.extractResolutions('紀錄：以下仍須核對原文\n主席：決議：保留原定計畫。').map(item => item.text), ['保留原定計畫。']);
});
