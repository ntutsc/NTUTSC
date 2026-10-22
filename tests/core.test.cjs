const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

test('公版簽到名冊保留班級、學號與學號前置零', () => {
  const roster = core.parseRoster('姓名,職稱,單位,出席類別,班級,學號\n測試同學,委員,學生議會,出席,化工三甲,00123456', 'csv');
  assert.deepEqual(roster.errors, []);
  assert.equal(roster.participants[0].className, '化工三甲');
  assert.equal(roster.participants[0].studentId, '00123456');
});

test('民國與西元日期，以及上午／下午邊界，得到相同的本地日期時間', () => {
  const roc = core.parseMeetingDateTime('民國115年10月15日', '下午2:30');
  const gregorian = core.parseMeetingDateTime('2026-10-15', '14:30');
  assert.equal(roc.valid, true);
  assert.equal(roc.isoLocal, gregorian.isoLocal);
  assert.equal(roc.isoLocal, '2026-10-15T14:30');
  assert.equal(core.parseMeetingDateTime('115/10/15', '12:00 AM').time24, '00:00');
  assert.equal(core.parseMeetingDateTime('115/10/15', '12:00 PM').time24, '12:00');
  assert.equal(core.parseMeetingDateTime('２０２６／１０／１５', '下午２時３０分').time24, '14:30');
});

test('嚴格拒絕不存在的日期與不合法時間', () => {
  assert.equal(core.parseMeetingDateTime('2024/2/29', '09:00').valid, true);
  for (const date of ['2026/2/29', '1900/2/29', '2026/4/31', '2026/0/12', '民國0年1月1日']) {
    assert.equal(core.parseMeetingDateTime(date, '09:00').valid, false, date);
  }
  for (const time of ['24:00', '14:60', '下午14:00', '0:30 AM', '9:30 AM PM']) {
    assert.equal(core.parseMeetingDateTime('2026/10/15', time).valid, false, time);
  }
  assert.equal(core.parseMeetingDateTime('西元2026年10月15日', '10:00', 'roc').valid, false);
});

test('CSV保留引號內的逗號、換行與雙引號，並辨識列席及副本', () => {
  const result = core.parseRoster('\uFEFF姓名,職稱,單位,出席類別\r\n王小明,主席,"行政,學務",出席\r\n"陳""二",顧問,"跨\n單位",列席\r\n李三,主任,秘書處,副本', '.csv');
  assert.deepEqual(result.errors, []);
  assert.equal(result.participants.length, 3);
  assert.equal(result.participants[0].unit, '行政,學務');
  assert.equal(result.participants[1].name, '陳"二');
  assert.equal(result.participants[1].unit, '跨\n單位');
  assert.equal(result.participants[1].category, 'observer');
  assert.equal(result.participants[2].category, 'copy');
  assert.equal(core.parseRoster('姓名,單位\n"未閉合,學務處', 'csv').participants.length, 0);
  assert.equal(core.parseRoster('姓名,單位\n"未閉合,學務處', 'csv').errors.length, 1);
});

test('文字與JSON名冊辨識類別、空值與重複資料', () => {
  const plain = core.parseRoster('出席：王一、李二\n列席：陳三\n副本：林四\n王一', 'txt');
  assert.deepEqual(plain.participants.map(p => p.category), ['present', 'present', 'observer', 'copy']);
  assert.equal(plain.warnings.length, 1);
  const json = core.parseRoster(JSON.stringify({ participants: ['王一', { 姓名: '李二', 類別: '列席' }, {}, null] }), 'json');
  assert.equal(json.participants.length, 2);
  assert.equal(json.participants[1].category, 'observer');
  assert.equal(json.warnings.length, 2);
  assert.equal(core.parseRoster('{}', 'json').errors.length, 1);
});

test('只摘取明確決議原文，保留行號且不將建議與未決事項當成決議', () => {
  const transcript = '主席：開始討論。\n委員：建議本案照案通過。\n本案尚未決議：仍需討論。\n主席：決議：下週五前送出修正版。\n主席：本議案修正後通過。\n決議：\n一、經費維持原額。\n二、由秘書處彙整。\n散會：17:00';
  const decisions = core.extractResolutions(transcript);
  assert.equal(decisions.length, 3);
  assert.equal(decisions[0].sourceLine, 4);
  assert.equal(decisions[0].text, '下週五前送出修正版。');
  assert.equal(decisions[1].text, '本議案修正後通過。');
  assert.equal(decisions[2].text, '一、經費維持原額。\n二、由秘書處彙整。');
  assert.equal(decisions[2].status, '待人工確認');
  assert.deepEqual(core.extractResolutions('委員：是否照案通過？\n大家還在討論經費。'), []);
  assert.equal(core.extractResolutions('主席：決定由秘書處彙整後送出。')[0].text, '由秘書處彙整後送出。');
  assert.deepEqual(core.extractResolutions('委員：希望決定由秘書處處理。\n請主席決定採取哪一案。'), []);
});

test('紀錄草稿標示待核對、空欄與決議出處，不憑空產生討論紀要', () => {
  const transcript = '主席：決議：補齊資料後再議。';
  const minutes = core.generateMinutes({ name: '學權常會', date: '115/10/15', time: '下午2:30', chair: '王一', participants: [{ name: '李二', category: 'observer' }] }, transcript);
  assert.match(minutes, /學權常會 會議紀錄（草稿）/);
  assert.match(minutes, /2026年10月15日 14:30/);
  assert.match(minutes, /受邀列席名冊（實際列席待核對）：李二/);
  assert.match(minutes, /實際出席人數：\n/);
  assert.doesNotMatch(minutes, /(?:^|\n)出席：/);
  assert.match(minutes, /地點：\n/); assert.doesNotMatch(minutes, /〔待補|〔待確認/);
  assert.match(minutes, /逐字稿第1行/);
  assert.match(minutes, /補齊資料後再議。/);
  assert.doesNotMatch(core.generateMinutes({}, '僅討論，下次再確認。'), /尚未找到明確決議|〔待補/);
});

test('邀請名冊與手動姓名合併去重，決議主文可重新擷取以同步六寶', () => {
  const minutes = core.generateMinutes({
    participants: [{ name: '王一', unit: '學務處', category: 'present' }, { name: '陳三', category: 'observer' }],
    attendees: '王一、李二', observers: '林四\n陳三', copies: '張五'
  }, '決議：\n一、完成初稿。\n二、下週再審。');
  assert.match(minutes, /受邀出席名冊（實際出席待核對）：學務處 王一、李二/);
  assert.match(minutes, /受邀列席名冊（實際列席待核對）：陳三、林四/);
  assert.match(minutes, /副本人員名冊：張五/);
  const mainMinutes = minutes.split('附錄：')[0];
  const extracted = core.extractResolutions(mainMinutes, 'minutes');
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].text, '一、完成初稿。\n二、下週再審。');
  assert.equal(extracted[0].sourceKind, 'minutes');
});

test('相鄰編號決議維持獨立，編號討論章節不會混入決議與來源', () => {
  const source = '1. 決議：通過甲案。\n2. 決議：通過乙案。\n一、討論另一案\n委員：尚待研議。\n3. 決定由秘書處補充說明。';
  const decisions = core.extractResolutions(source, 'minutes');
  assert.deepEqual(decisions.map(item => item.text), ['通過甲案。', '通過乙案。', '由秘書處補充說明。']);
  assert.deepEqual(decisions.map(item => item.sourceLine), [1, 2, 5]);
  assert.deepEqual(decisions.map(item => item.sourceText), ['1. 決議：通過甲案。', '2. 決議：通過乙案。', '3. 決定由秘書處補充說明。']);
  const generated = core.generateMinutes({}, '', [{ text: '通過甲案。' }, { text: '通過乙案。' }]);
  assert.deepEqual(core.extractResolutions(generated.split('附錄：')[0], 'minutes').map(item => item.text), ['通過甲案。', '通過乙案。']);
  const leadingBlankLines = core.extractResolutions('\n\n  決議：通過丙案。\n');
  assert.equal(leadingBlankLines[0].sourceLine, 3);
  assert.equal(leadingBlankLines[0].sourceText, '  決議：通過丙案。');
});
