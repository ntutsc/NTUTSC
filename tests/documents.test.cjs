const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const docs = require('../documents.js');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';

test('six document names follow actual local templates and old agenda projects still open', () => {
  assert.deepEqual(docs.types.map(({ id, label }) => [id, label]), [['notice','會議通知'], ['signin','會議簽到'], ['establishment','成會單'], ['proposal','提案單'], ['resolutions','決議單'], ['minutes','會議記錄']]);
  for (const { id } of docs.types) {
    const html = docs.renderDocumentPage(id, {});
    assert.ok(html.startsWith('<!doctype html>'));
    assert.match(html, /@page \{ size: A4 portrait; margin: 12.7mm/);
    assert.match(html, /window\.print\(\)/);
    assert.match(html, /<h1>國立臺北科技大學-學生議會 /);
    assert.match(html, /data:image\/jpeg;base64,/);
    assert.doesNotMatch(html, /待填寫|待確認|同出席者/);
    assert.ok(!html.includes('__ORIGINAL_WATERMARK'));
    assert.ok(!html.includes('MEETING STUDIO'));
  }
  assert.equal(docs.render('agenda', {}), docs.render('establishment', {}));
  assert.throws(() => docs.render('__proto__', {}), /不支援的文件類型/);
});

test('retained template provenance matches recorded original hashes', () => {
  const metadata = require('../templates/metadata.json').templates;
  for (const [id, source] of Object.entries(docs.templateInfo.sources)) {
    const local = path.resolve(__dirname, '..', '..', '..', '會議六寶公版', source.file);
    if (fs.existsSync(local)) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(local)).digest('hex'), source.sha256);
    assert.equal(metadata[id].originalSha256 || metadata[id].sha256, source.sha256);
    assert.match(source.sha256, /^[a-f0-9]{64}$/);
  }
});

test('public template literal fields are preserved and no instructional sample names leak', () => {
  const required = {
    notice: ['受文者：','發文日期：','發文字號：','速別：','附件：','會議事由：','副本：'],
    establishment: ['會議類型','開會時間','開會地點','開會事由','連署人','會議大綱','程序'],
    proposal: ['提案人','連署人','提案日期','前次議案編碼','後次議案編碼','提案單位','提案主旨','說明','討論資料','辦法'],
    resolutions: ['會議主席','會議紀錄','應到人數','實到人數','前次議案編碼','後次議案編碼','提案主旨','說明','討論資料','辦法','決議'],
    minutes: ['會議類型：','召 集 人：','應到/實到/缺席人數：','會議內容：','審核簽章處']
  };
  for (const [id, labels] of Object.entries(required)) {
    const html = docs.render(id, {}).replace(/<img[^>]*>/g, '');
    for (const label of labels) assert.ok(html.includes(label), id + ': ' + label);
    assert.ok(!html.includes('XXX'));
    assert.ok(!html.includes('鄭敏新'));
    assert.ok(!html.includes('需達三人'));
  }
});

test('user text is escaped in metadata, descriptions, rosters, attachments and decisions', () => {
  const attack = '<img src=x onerror="alert(1)">';
  const data = {
    meetingName: attack, chair: attack, reason: attack, subject: attack, explanation: attack,
    minutesText: attack, discussion: attack, outline: attack, transcript: attack, reference: attack,
    attendees: attack, observers: attack, actualAttendees: attack, copyRecipients: attack,
    attachments: [{ name: attack, purpose: attack }],
    participants: [{ name: attack, className: attack, studentId: attack, category: '受邀出席' }],
    resolutions: [{ text: attack, owner: attack, dueDate: attack, sourceText: attack, sourceLine: attack }]
  };
  for (const { id } of docs.types) {
    const html = docs.renderDocumentPage(id, data);
    assert.ok(!html.includes('<img src=x'), id);
    assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  }
});

test('invited people never become actual attendance or inferred counts', () => {
  const html = docs.render('minutes', { attendees: '受邀甲', observers: '受邀乙', participants: [{ name: '受邀丙', category: '出席' }] });
  assert.ok(!html.includes('受邀甲'));
  assert.ok(!html.includes('受邀乙'));
  assert.ok(!html.includes('受邀丙'));
  assert.match(html, /出 席 者：<\/b><\/td>/); assert.doesNotMatch(html, /待簽到表或人工確認/);
  const actual = docs.render('minutes', { actualAttendees: '實到甲', actualObservers: '實到乙', expectedCount: 4, attendanceCount: 3, absentCount: 1 });
  assert.match(actual, /實到甲/);
  assert.match(actual, /實到乙/);
  assert.match(actual, /4 \/ 3 \/ 1/);
});

test('seven-column signin keeps class and student ID and leaves attendance evidence blank', () => {
  const html = docs.render('signin', { participants: [{ name: '陳甲', className: '資工三甲', studentId: '115123456', category: '受邀出席' }, { name: '副本甲', category: '副本' }] });
  assert.match(html, /<th>序<\/th><th>班級<\/th><th>學號<\/th><th>姓名<\/th><th>簽到時間<\/th><th>簽到<\/th><th>備註<\/th>/);
  assert.match(html, /資工三甲<\/td><td>115123456<\/td><td>陳甲<\/td><td>：<\/td><td><\/td><td><\/td>/);
  assert.ok(!html.includes('副本甲'));
  assert.equal((html.match(/class="row-number"/g) || []).length, 15);
});

test('proposal and resolution share fields while decisions retain evidence and confirmation', () => {
  const data = { subject: '預算案', explanation: '項目說明', proposalUnit: '學權委員會', discussion: '附件參照', proposalMethod: '送交審查', previousCode: 'SC-1', nextCode: 'SC-3', resolutions: [{ text: '下次會議討論預算', sourceLine: 4, sourceText: '預算留待下次會議討論' }, { text: '寄送附件', status: 'confirmed', owner: '秘書', dueDate: '2026-10-20' }] };
  for (const id of ['proposal', 'resolutions']) for (const text of ['預算案','項目說明','學權委員會','附件參照','送交審查','SC-1','SC-3']) assert.ok(docs.render(id, data).includes(text));
  const html = docs.render('resolutions', data);
  assert.match(html, /下次會議討論預算/); assert.doesNotMatch(html, /下次會議討論預算（待確認）/);
  assert.match(html, /原文第 4 行：預算留待下次會議討論/);
  assert.match(html, /寄送附件（已確認）/);
  assert.match(html, /負責人：秘書；期限：2026-10-20/);
  assert.ok(!docs.render('proposal', data).includes('下次會議討論預算'));
});

test('resolution votes, outcome and amendment are explicit and never inferred from counts', () => {
  const outcomes = { adopted: '照案通過', amended: '修正後通過', rejected: '不予通過', withdrawn: '撤案' };
  for (const [outcome, label] of Object.entries(outcomes)) {
    const html = docs.render('resolutions', { resolutions: [{ text: '調整定期會議', voteFor: '3', voteAgainst: 0, outcome, amendment: outcome === 'amended' ? '改為每月一次' : '', status: 'pending' }] });
    assert.match(html, /調整定期會議/); assert.doesNotMatch(html, /（待確認）/);
    assert.ok(html.includes('表決：同意3人／不同意0人；結果：' + label));
    if (outcome === 'amended') assert.match(html, /修正內容：改為每月一次/);
    else assert.ok(!html.includes('修正內容：'));
  }
  const unchosen = docs.render('resolutions', { resolutions: [{ text: '照案通過的原文尚待確認', voteFor: 10, voteAgainst: 0, outcome: 'pending', status: 'confirmed' }] });
  assert.ok(!unchosen.includes('結果：'));
  assert.ok(!unchosen.includes('結果：照案通過'));
  const missing = docs.render('resolutions', { resolutions: [{ text: '尚無表決數據', outcome: 'amended' }] });
  assert.match(missing, /結果：修正後通過/); assert.doesNotMatch(missing, /表決：|修正內容：|待確認/);
  const escaped = docs.render('resolutions', { resolutions: [{ text: '文字', voteFor: '<script>', voteAgainst: '<b>', amendment: '<img src=x>', outcome: 'amended' }] });
  assert.match(escaped, /同意&lt;script&gt;人／不同意&lt;b&gt;人/);
  assert.match(escaped, /修正內容：&lt;img src=x&gt;/);
  assert.ok(!escaped.includes('<img src=x>'));
});

test('each tracked decision exports its own optional previous meeting reference as escaped text', () => {
  const data = {
    reference: 'SC-CURRENT', previousCode: 'PROPOSAL-PREVIOUS',
    resolutions: [
      { text: '追蹤第一案', previousMeetingReference: 'SC-220014', owner: '秘書', dueDate: '2026-10-20' },
      { text: '追蹤第二案', previousMeetingReference: '<img src=x onerror="alert(1)">' },
      { text: '無上次字號的案' }
    ]
  };
  for (const kind of ['resolutions', 'minutes']) {
    const html = docs.render(kind, data);
    assert.match(html, /上次會議字號：SC-220014；負責人：秘書；期限：2026-10-20/);
    assert.match(html, /上次會議字號：&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
    assert.equal((html.match(/上次會議字號：/g) || []).length, 2);
    assert.ok(!html.includes('<img src=x'));
    assert.ok(!html.includes('上次會議字號：SC-CURRENT'));
    assert.ok(!html.includes('上次會議字號：PROPOSAL-PREVIOUS'));
    const blank = docs.render(kind, { ...data, resolutions: [{ text: '舊案', previousMeetingReference: '   ' }] });
    assert.ok(!blank.includes('上次會議字號：'));
  }
});

test('embedded stamps are anchored to original signature roles and survive printable export', () => {
  const data = { stamps: [{ dataUrl: png, role: 'chair', widthMm: 24, offsetX: 2, offsetY: -1, rotation: 8, opacity: .8, documents: ['proposal'] }, { dataUrl: png, role: 'recorder', documents: ['minutes'] }] };
  const proposal = docs.renderDocumentPage('proposal', data);
  assert.match(proposal, /class="meeting-stamp" data-stamp-role="chair"/);
  assert.match(proposal, /width:24mm;opacity:0.8/);
  assert.match(proposal, /rotate\(8deg\)/);
  assert.ok(proposal.includes(png));
  assert.ok(!docs.render('minutes', data).includes('data-stamp-role="chair"'));
  assert.match(docs.render('minutes', data), /data-stamp-role="recorder"/);
  assert.ok(!docs.render('signin', data).includes('class="meeting-stamp"'));
  assert.equal(docs.stampMarkup({ stamps: [{ role: 'chair', dataUrl: png, documents: [] }] }, 'chair', 'minutes'), '');
});

test('stamps reject active or remote formats and clamp imported positioning', () => {
  for (const url of ['javascript:alert(1)', 'https://example.com/stamp.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+', 'data:image/png;base64,a" onerror="alert(1)']) {
    assert.equal(docs.stampMarkup({ stamps: [{ role: 'chair', dataUrl: url }] }, 'chair', 'minutes'), '');
  }
  const html = docs.stampMarkup({ stamps: [{ role: 'chair', dataUrl: png, widthMm: 999, offsetX: 999, offsetY: -999, rotation: 999, opacity: 8, name: '<script>' }] }, 'chair', 'minutes');
  assert.match(html, /width:60mm;opacity:1/);
  assert.match(html, /15mm/);
  assert.match(html, /-15mm/);
  assert.match(html, /rotate\(30deg\)/);
  assert.match(html, /alt="&lt;script&gt;"/);
});

test('uses normalized ROC 24-hour date and actual meeting code', () => {
  const html = docs.render('notice', { reference: 'SC-220001', dateTimeLabel: '中華民國 115 年 10 月 15 日 星期四 09:05', date: '2026-10-15', time: '9:05 AM' });
  assert.match(html, /SC-220001/);
  assert.match(html, /星期四 09:05/);
  assert.ok(!html.includes('2026-10-15'));
  assert.ok(!html.includes('9:05 AM'));
});

test('edited minutes override transcript and raw transcripts remain identified as unverified', () => {
  assert.match(docs.render('minutes', { transcript: '主席：先確認預算。' }), /原始轉錄文字（待整理核對）/);
  const edited = docs.render('minutes', { transcript: '不要重複此原文', minutesText: '完整草稿', minutesBody: '整理後的會議內容' });
  assert.match(edited, /整理後的會議內容/);
  assert.ok(!edited.includes('不要重複此原文'));
  assert.ok(!edited.includes('完整草稿'));
  const decisions = [{ text: '通過預算案', status: 'confirmed' }, { text: '下次確認時程', status: 'pending' }];
  const allPresent = docs.render('minutes', { minutesBody: '壹、提案討論\n一、通過預算案。\n二、下次確認時程。', resolutions: decisions });
  assert.equal((allPresent.match(/通過預算案/g) || []).length, 1);
  assert.equal((allPresent.match(/下次確認時程/g) || []).length, 1);
  assert.ok(!allPresent.includes('<p><b>決議：</b></p>'));
  const somePresent = docs.render('minutes', { minutesBody: '壹、提案討論\n一、通過預算案。', resolutions: decisions });
  assert.equal((somePresent.match(/通過預算案/g) || []).length, 1);
  assert.match(somePresent, /下次確認時程/); assert.doesNotMatch(somePresent, /下次確認時程（待確認）/);
});

test('closing time is normalized and appears once when already in the edited body', () => {
  const present = docs.render('minutes', { minutesBody: '壹、散會\n一、散會時間：16:05', adjournTime: '下午4:5' });
  assert.equal((present.match(/散會時間/g) || []).length, 1);
  assert.ok(!present.includes('下午4:5'));
  const missing = docs.render('minutes', { minutesBody: '壹、提案討論\n一、完成審查。', adjournTime: '下午4:5' });
  assert.match(missing, /散會時間：16:05<\/p>/);
  assert.equal((missing.match(/散會時間/g) || []).length, 1);
});

test('proposal uses its own date and 24-hour time without borrowing the meeting date', () => {
  const data = { dateTimeLabel: '中華民國 115 年 10 月 15 日 星期四 09:05', proposalDate: '115/3/3', proposalTime: '下午2:5' };
  const html = docs.render('proposal', data);
  assert.match(html, /中華民國 115 年 03 月 03 日 星期二 14:05/);
  assert.ok(!html.includes('10 月 15 日'));
  const preformatted = docs.render('proposal', { ...data, proposalDateTimeLabel: '中華民國 115 年 03 月 02 日 星期一 08:09' });
  assert.match(preformatted, /星期一 08:09/);
  assert.ok(!preformatted.includes('星期二 14:05'));
  const missing = docs.render('proposal', { dateTimeLabel: data.dateTimeLabel });
  assert.match(missing, /提案日期<\/th><td class="field-value"><\/td>/);
  assert.ok(!missing.includes(data.dateTimeLabel));
});

test('notice issue date is independent and stays blank unless explicitly supplied', () => {
  const data = { proposalDate: '115/3/3', proposalTime: '下午2:5', date: '2026/10/15', time: '9:5 AM' };
  const html = docs.render('notice', data);
  assert.match(html, /發文日期：<\/b><\/p>/);
  assert.match(html, /中華民國 115 年 10 月 15 日 星期四 09:05/);
  const overridden = docs.render('notice', { ...data, issueDate: '2026-03-04' });
  assert.match(overridden, /發文日期：<\/b>中華民國 115 年 03 月 04 日<\/p>/);
  const labelOnly = docs.render('notice', { proposalDateTimeLabel: '中華民國 115 年 03 月 03 日 星期二 14:05' });
  assert.match(labelOnly, /發文日期：<\/b><\/p>/);
  assert.match(docs.render('notice', { reference: 'SC-220003' }), /發文字號：<\/b>北科大學自\(　\)議字第 SC-220003 號<\/p>/);
  const explicitNumber = docs.render('notice', { reference: 'SC-220003', issueNumber: '北科大學自(115)議字第 SC-220003 號' });
  assert.match(explicitNumber, /發文字號：<\/b>北科大學自\(115\)議字第 SC-220003 號<\/p>/);
  assert.ok(!explicitNumber.includes('(113)'));
});

test('proposal and resolution explanations and discussion follow the source list instructions', () => {
  const data = { explanation: '調整第四條\n一、保留使用者編號\n- 新增第四條之一', discussion: '修法對照表\nhttps://example.com/reference', attachments: [{ name: '預算.pdf', purpose: '核對經費' }] };
  for (const type of ['proposal', 'resolutions']) {
    const html = docs.render(type, data);
    assert.match(html, />一、<\/span>調整第四條<\/p>/);
    assert.match(html, />二、<\/span>保留使用者編號<\/p>/);
    assert.match(html, />三、<\/span>新增第四條之一<\/p>/);
    assert.match(html, />一、<\/span>修法對照表<br>https:\/\/example.com\/reference<\/p>/);
    assert.match(html, />二、<\/span>預算.pdf：核對經費<\/p>/);
    assert.ok(!html.includes('二、一、')); assert.match(html, /data-paragraph-level="1"/);
  }
  assert.match(docs.render('proposal', { explanation: '無', discussion: '略' }), />一、<\/span>無<\/p>/);
});

test('source title spelling, native font sizes and adjacent minutes lines are preserved', () => {
  assert.match(docs.render('minutes', {}), /<h1>國立臺北科技大學-學生議會 會議紀錄<\/h1>/);
  assert.match(docs.styles, /font: 12pt\/1.5 "Times New Roman","DFKai-SB","標楷體"/);
  assert.match(docs.styles, /\.notice-details \{ font-size: 14pt/);
  assert.match(docs.styles, /\.notice-recipient \{ font-size: 18pt/);
  assert.match(docs.styles, /\.notice-issue \{ font-size: 10pt/);
  assert.match(docs.styles, /\.signin-meta \{ font-size: 14pt/);
  assert.match(docs.styles, /\.minutes-body p \{ margin: 0; \}/);
});

test('three optional cosigner stamps occupy the existing cosigner field', () => {
  const data = { coSigners: '甲、乙、丙', stamps: ['cosigner1', 'cosigner2', 'cosigner3'].map(role => ({ role, dataUrl: png, widthMm: 18, documents: ['establishment', 'proposal'] })) };
  for (const type of ['establishment', 'proposal']) {
    const html = docs.render(type, data);
    assert.match(html, /連署人<\/th><td class="field-value"><div class="cosigners-field cosigners-with-stamps">甲、乙、丙/);
    assert.equal((html.match(/class="cosigner-stamp-anchor"/g) || []).length, 3);
    for (const role of ['cosigner1', 'cosigner2', 'cosigner3']) assert.ok(html.includes('data-stamp-role="' + role + '"'));
  }
  assert.ok(!docs.render('resolutions', data).includes('cosigner-stamps'));
  const noImages = docs.render('proposal', { coSigners: '甲、乙、丙' });
  assert.ok(!noImages.includes('cosigners-with-stamps'));
  const onlyThird = docs.render('proposal', { coSigners: '甲、乙、丙', stamps: [data.stamps[2]] });
  assert.equal((onlyThird.match(/class="cosigner-stamp-anchor"/g) || []).length, 3);
  assert.equal((onlyThird.match(/data-stamp-role="cosigner3"/g) || []).length, 1);
});

test('blank cosigner names remain blank even when a cosigner stamp is present', () => {
  for (const kind of ['establishment', 'proposal']) {
    const html = docs.render(kind, { coSigners: '', stamps: [{ role: 'cosigner1', dataUrl: png, documents: [kind] }] });
    assert.match(html, /cosigners-with-stamps"><div class="cosigner-stamps">/);
    assert.match(html, /data-stamp-role="cosigner1"/); assert.doesNotMatch(html, /待填寫|待確認/);
  }
});

test('optional document fields stay blank without borrowing unrelated values or inventing missing vote details', () => {
  const notice = docs.render('notice', {});
  assert.match(notice, /受文者：<\/b><\/p>/); assert.match(notice, /附件：<\/b><\/p>/); assert.match(notice, /發文字號：<\/b><\/p>/);
  const proposal = docs.render('proposal', { headerTitle: '頁首的委員會' });
  assert.match(proposal, /提案單位<\/th><td class="field-value"><\/td>/);
  const decisions = docs.render('resolutions', { resolutions: [{ text: '已記錄主文', voteAgainst: 0, origin: 'manual' }] });
  assert.match(decisions, /表決：不同意0人/); assert.match(decisions, /來源：人工輸入/);
  assert.doesNotMatch(decisions, /表決：同意|負責人：|期限：|結果：|修正內容：|待確認|待核對/);
});

test('outline and minutes render four separate hanging-indent paragraph levels instead of a flat text block', () => {
  const input = '壹、報告\n一、秘書處\n(一)工作進度\n1.完成資料\n2.完成檢查';
  for (const [kind, data] of [['establishment', { outline: input }], ['minutes', { minutesBody: input }]]) {
    const html = docs.render(kind, data);
    const levels = [...html.matchAll(/data-paragraph-level="(\d)"/g)].map(match => Number(match[1]));
    assert.deepEqual(levels, [0, 1, 2, 3, 3]);
    assert.match(html, /margin-left:0em;padding-left:2em;text-indent:-2em"><span class="paragraph-prefix" style="display:inline-block;width:2em;text-indent:0">壹、<\/span>報告<\/p>/);
    assert.match(html, /margin-left:6em;padding-left:2em;text-indent:-2em"><span class="paragraph-prefix" style="display:inline-block;width:2em;text-indent:0">1\.<\/span>完成資料<\/p>/);
    assert.ok(!html.includes('壹、報告\n一、秘書處'));
  }
});
