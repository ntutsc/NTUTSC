const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const rules = require('../template-rules.js');

const codes = data => rules.evaluate(data).map(item => item.code);
const valid = () => ({ meetingName: '115年學權常會', date: '115/10/15', time: '下午2:30', reference: 'SC-220015', issueNumber: '北科大學自(115)議字第 SC-220015 號', recorder: '紀錄甲', location: '學生活動中心三樓學生議會辦公室', issueDate: '115/10/1', proposalDate: '2026-10-01', proposalTime: '09:30', priority: '普通件', coSigners: '甲、乙、丙', expectedCount: '3', attendanceCount: '2', absentCount: '1', actualAttendees: '甲、乙', attendees: '甲、乙、丙' });

test('六份公版指引涵蓋原稿的送件、字體、簽到、議案追蹤與紀錄格式說明', () => {
  assert.deepEqual(rules.guidance.map(item => item.id), ['notice', 'signin', 'establishment', 'proposal', 'resolutions', 'minutes']);
  for (const item of rules.guidance) { assert.ok(item.label); assert.ok(item.items.length >= 3); }
  const content = rules.guidance.map(item => item.items.join('\n')).join('\n');
  for (const required of ['14pt', '12pt', '標楷體', 'Arial', '程序主委', '紙本', '三位連署人', '下次會議成會後手填', '〔壹、〕', '議員加會議紀錄']) assert.ok(content.includes(required), required);
  assert.equal(rules.version, 1);
  assert.equal(rules.sources.length, 6);
  for (const item of rules.sources) { assert.ok(item.pdf.endsWith('.pdf')); assert.ok(item.docx.endsWith('.docx')); }
});

test('七天、同日與超過七天的速別採日曆天差，不讀取目前時鐘', () => {
  for (const [date, issueDate, days, value] of [
    ['115/10/15', '2026-10-08', 7, '急件'],
    ['2026-10-15', '民國115年10月15日', 0, '急件'],
    ['2026-10-15', '115/10/7', 8, '普通件'],
    ['2024-03-01', '2024-02-23', 7, '急件'],
    ['2026-01-03', '2025-12-27', 7, '急件']
  ]) {
    const result = rules.suggestPriority({ date, issueDate });
    assert.equal(result.days, days); assert.equal(result.value, value); assert.match(result.reason, /公版/);
  }
  assert.equal(rules.suggestPriority({ date: '115/10/15', proposalDate: '115/10/8' }).value, '急件');
  assert.equal(rules.suggestPriority({ dateTime: { valid: true, isoDate: '2026-10-15' }, issueDate: '115/10/1' }).days, 14);
});

test('錯誤、缺失或反向日期不產生速別；反向日期列為待修正', () => {
  for (const data of [{}, { date: '2026-02-29', issueDate: '2026-02-20' }, { date: '2026-10-15', issueDate: '2026-10-16' }, { date: '2026-10-15', issueDate: '???', proposalDate: '2026-10-01' }]) assert.equal(rules.suggestPriority(data), null);
  const data = { ...valid(), issueDate: '115/10/16' };
  assert.equal(rules.evaluate(data).find(item => item.code === 'ISSUE_AFTER_MEETING').level, 'error');
  assert.equal(rules.suggestPriority({ date: '民國115年10月15日', calendar: 'gregorian', issueDate: '2026-10-01' }), null);
});

test('發文與提案日期比較曆日而非原始字串，速別僅提示且不改表單', () => {
  const data = valid();
  assert.deepEqual(rules.evaluate(data), []);
  data.proposalDate = '115/10/2';
  assert.ok(codes(data).includes('ISSUE_PROPOSAL_DATE_MISMATCH'));
  data.issueDate = '2026/10/8';
  const snapshot = JSON.stringify(data);
  assert.ok(codes(data).includes('PRIORITY_MISMATCH'));
  assert.equal(JSON.stringify(data), snapshot);
});

test('發文日期可沿用提案日期，提案時間獨立核對而不沿用開會時間', () => {
  const data = { ...valid(), issueDate: '' };
  assert.ok(!codes(data).includes('MISSING_ISSUE_DATE'));
  assert.deepEqual(rules.evaluate(data), []);
  data.proposalTime = '';
  assert.ok(codes(data).includes('MISSING_PROPOSAL_TIME'));
  data.proposalDateTimeLabel = '中華民國 115 年 10 月 01 日 星期四 09:30';
  assert.ok(!codes(data).includes('MISSING_PROPOSAL_TIME'));
  data.proposalTime = '25:00';
  assert.ok(codes(data).includes('INVALID_PROPOSAL_TIME'));
  data.proposalTime = '下午2:30';
  assert.ok(!codes(data).includes('INVALID_PROPOSAL_TIME'));
  data.proposalDate = '';
  assert.ok(codes(data).includes('MISSING_ISSUE_DATE'));
});

test('程序主委確認與後次編碼依明確確認狀態提示，未填編碼時不臆測', () => {
  assert.ok(codes({ ...valid(), procedureConfirmed: false }).includes('PROCEDURE_CONFIRMATION_PENDING'));
  assert.ok(!codes({ ...valid(), procedureConfirmed: true }).includes('PROCEDURE_CONFIRMATION_PENDING'));
  assert.ok(!codes({ ...valid(), meetingName: '', procedureConfirmed: false }).includes('PROCEDURE_CONFIRMATION_PENDING'));
  assert.ok(codes({ ...valid(), nextCode: 'SC-220016', nextMeetingConfirmed: false }).includes('NEXT_MEETING_CODE_UNCONFIRMED'));
  assert.ok(!codes({ ...valid(), nextCode: '', nextMeetingConfirmed: false }).includes('NEXT_MEETING_CODE_UNCONFIRMED'));
  assert.ok(!codes({ ...valid(), nextCode: 'SC-220016', nextMeetingConfirmed: true }).includes('NEXT_MEETING_CODE_UNCONFIRMED'));
});

test('逐項決議驗證非負整數票數，零票合法且不由票數推定結果', () => {
  const data = { ...valid(), resolutions: [{ text: '第一案', voteFor: '2', voteAgainst: '0', outcome: 'pending' }] };
  const snapshot = JSON.stringify(data);
  const messages = rules.evaluate(data);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].code, 'RESOLUTION_OUTCOME_UNCONFIRMED');
  assert.equal(messages[0].field, 'resolutionList');
  assert.equal(JSON.stringify(data), snapshot);
  data.resolutions[0].outcome = 'rejected';
  assert.deepEqual(rules.evaluate(data), []);
  for (const bad of ['-1', '1.5', '一', Infinity, '9007199254740992']) {
    assert.ok(codes({ ...valid(), resolutions: [{ voteFor: bad, voteAgainst: '0', outcome: 'adopted' }] }).includes('INVALID_RESOLUTION_VOTE_FOR'), String(bad));
  }
  assert.ok(codes({ ...valid(), resolutions: [{ voteFor: '0', voteAgainst: '-1', outcome: 'adopted' }] }).includes('INVALID_RESOLUTION_VOTE_AGAINST'));
});

test('決議票數缺欄與修正內容缺填分開提示，未填票數仍可保留已確認結果', () => {
  const data = { ...valid(), resolutions: [{ voteFor: '0', voteAgainst: '', outcome: 'adopted' }, { voteFor: '', voteAgainst: '', outcome: 'amended', amendment: '' }] };
  const messages = rules.evaluate(data);
  assert.ok(messages.some(item => item.code === 'RESOLUTION_VOTE_PAIR_INCOMPLETE' && item.message.includes('第 1 項')));
  assert.ok(messages.some(item => item.code === 'RESOLUTION_AMENDMENT_MISSING' && item.message.includes('第 2 項')));
  assert.ok(!messages.some(item => item.code === 'RESOLUTION_OUTCOME_UNCONFIRMED'));
  assert.ok(messages.every(item => item.field === 'resolutionList'));
  data.resolutions[0].voteAgainst = '0';
  data.resolutions[1].amendment = '第二條修正為每月公告。';
  assert.deepEqual(rules.evaluate(data), []);
});

test('表決人數大於實到只提醒核對，不決定通過結果或變更原始資料', () => {
  const data = { ...valid(), resolutions: [{ voteFor: 3, voteAgainst: 0, outcome: 'adopted' }] };
  const snapshot = JSON.stringify(data);
  const message = rules.evaluate(data).find(item => item.code === 'RESOLUTION_VOTES_EXCEED_ATTENDANCE');
  assert.equal(message.level, 'warning');
  assert.equal(message.field, 'resolutionList');
  assert.equal(JSON.stringify(data), snapshot);
  assert.ok(!rules.evaluate(data).some(item => item.level === 'error'));
  assert.ok(!codes({ ...data, attendanceCount: '' }).includes('RESOLUTION_VOTES_EXCEED_ATTENDANCE'));
});

test('空白欄位可保留草稿，連署人依不重複姓名計數', () => {
  const empty = rules.evaluate({});
  assert.ok(empty.some(item => item.code === 'MISSING_MEETING_NAME'));
  assert.ok(empty.some(item => item.code === 'MISSING_REFERENCE'));
  assert.ok(empty.some(item => item.code === 'MISSING_RECORDER'));
  assert.ok(empty.some(item => item.code === 'MISSING_MEETING_DATE'));
  assert.ok(empty.some(item => item.code === 'MISSING_MEETING_TIME'));
  assert.ok(empty.every(item => item.level !== 'error'));
  assert.ok(codes({ ...valid(), issueNumber: '' }).includes('MISSING_ISSUE_NUMBER'));
  for (const cosigners of ['', '甲、甲、乙', ['甲', { name: '乙' }, { name: ' 甲 ' }]]) assert.ok(codes({ ...valid(), coSigners: cosigners }).includes('COSIGNERS_BELOW_THREE'));
  assert.ok(!codes({ ...valid(), coSigners: '甲\n乙；丙' }).includes('COSIGNERS_BELOW_THREE'));
});

test('人數與簽到錯誤不推定受邀者實際出席，也不執行成會門檻判定', () => {
  assert.equal(rules.evaluate({ ...valid(), attendanceCount: '4', absentCount: '0' }).find(item => item.code === 'ACTUAL_EXCEEDS_EXPECTED').level, 'error');
  assert.ok(codes({ ...valid(), attendanceCount: '1' }).includes('ATTENDANCE_SUM_MISMATCH'));
  assert.ok(!codes({ ...valid(), attendanceCount: '1', absentCount: '' }).includes('ATTENDANCE_SUM_MISMATCH'));
  assert.ok(codes({ ...valid(), expectedCount: '2.5' }).includes('INVALID_EXPECTED_COUNT'));
  assert.ok(codes({ ...valid(), attendanceCount: '-1' }).includes('INVALID_ATTENDANCE_COUNT'));
  assert.ok(!codes({ ...valid(), expectedCount: '0', attendanceCount: '0', absentCount: '0' }).some(code => /COUNT|EXCEEDS|SUM/.test(code)));
  const data = { ...valid(), actualAttendees: '', attendanceCount: '', absentCount: '' };
  const snapshot = JSON.stringify(data);
  assert.ok(codes(data).includes('ACTUAL_ATTENDEES_UNCONFIRMED'));
  assert.ok(codes(data).includes('ATTENDANCE_COUNTS_UNCONFIRMED'));
  assert.equal(JSON.stringify(data), snapshot);
  assert.ok(!JSON.stringify(rules.evaluate(data)).includes('已成會'));
});

test('統一蓋章提示按文件與角色核對，不要求未啟用的文件', () => {
  const stamp = (role, documents = ['establishment']) => ({ role, documents, dataUrl: 'data:image/png;base64,example' });
  const data = { ...valid(), signatureMethod: 'stamp', stamps: [stamp('convener')] };
  const warnings = rules.evaluate(data).filter(item => item.code.startsWith('INCOMPLETE_STAMPS_'));
  assert.equal(warnings.length, 1);
  assert.deepEqual(warnings[0].documents, ['establishment']);
  assert.match(warnings[0].message, /程序委員會主委、議長/);
  assert.ok(codes(data).includes('INCOMPLETE_COSIGNER_STAMPS_ESTABLISHMENT'));
  data.stamps.push(stamp('procedure'), stamp('chair'), stamp('cosigner1'), stamp('cosigner2'), stamp('cosigner3'));
  assert.deepEqual(rules.evaluate(data), []);
  data.signatureMethod = 'handwritten';
  assert.ok(codes(data).includes('MIXED_SIGNATURE_METHOD'));
  data.stamps = [stamp('chair', [])];
  assert.ok(!codes(data).includes('MIXED_SIGNATURE_METHOD'));
  data.signatureMethod = 'stamp';
  assert.ok(codes(data).includes('STAMPS_NOT_PLACED'));
});

test('三位連署人姓名與三張連署簽章分開核對，使用紙本的其他文件不被誤列缺章', () => {
  const data = { ...valid(), signatureMethod: 'stamp', stamps: [{ role: 'cosigner1', documents: ['proposal'], dataUrl: 'image' }] };
  const messages = rules.evaluate(data);
  assert.ok(messages.some(item => item.code === 'INCOMPLETE_STAMPS_PROPOSAL'));
  assert.match(messages.find(item => item.code === 'INCOMPLETE_COSIGNER_STAMPS_PROPOSAL').message, /乙、丙/);
  assert.ok(!messages.some(item => item.code.includes('ESTABLISHMENT')));
  data.signatureMethod = 'handwritten';
  assert.ok(!codes(data).includes('INCOMPLETE_COSIGNER_STAMPS_PROPOSAL'));
});

test('每則檢查都有可定位欄位、層級與六寶文件識別碼', () => {
  const known = rules.guidance.map(item => item.id);
  for (const item of rules.evaluate({ ...valid(), date: '115/2/30', time: '25:00', coSigners: '甲', expectedCount: '五', attendanceCount: '6', absentCount: '-1', signatureMethod: 'handwritten', stamps: [{ role: 'chair', dataUrl: 'image' }] })) {
    assert.ok(item.code); assert.ok(['error', 'warning', 'info'].includes(item.level)); assert.ok(item.field); assert.ok(item.message);
    assert.ok(item.documents.length); assert.ok(item.documents.every(document => known.includes(document)));
  }
  assert.ok(codes({ ...valid(), time: '25:00' }).includes('INVALID_MEETING_TIME'));
});

test('瀏覽器可獨立載入規則，在未載入 core 時仍能正確處理日期邊界', () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../template-rules.js'), 'utf8'), context);
  assert.equal(context.MeetingTemplateRules.suggestPriority({ date: '２０２６／１０／１５', issueDate: '民國１１５年１０月８日' }).days, 7);
  assert.equal(context.MeetingTemplateRules.suggestPriority({ date: '2026-02-29', issueDate: '2026-02-20' }), null);
  assert.equal(context.MeetingTemplateRules.suggestPriority({ date: '民國0年1月1日', issueDate: '2026-02-20' }), null);
  assert.equal(context.MeetingTemplateRules.suggestPriority({ dateTime: { valid: true, year: 2024, month: 3, day: 1 }, proposalDate: '2024-02-23' }).value, '急件');
  assert.equal(context.MeetingTemplateRules.suggestPriority({ dateTime: { valid: false, year: 2024, month: 3, day: 1 }, proposalDate: '2024-02-23' }), null);
});
