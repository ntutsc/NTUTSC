const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const paragraphs = require('../document-paragraphs.js');

test('canonical four levels normalize numbering and reset child counters under each parent', () => {
  const records = paragraphs.parse('壹、報告\n一、單位報告\n(一)進度\n1.完成資料\n2.完成檢查\n(二)待辦\n3.提交資料\n二、其他報告\n(三)附件\n4.確認版本\n貳、討論\n三、第一案');
  assert.deepEqual(records.map(item => item.level), [0, 1, 2, 3, 3, 2, 3, 1, 2, 3, 0, 1]);
  assert.deepEqual(records.map(item => item.prefix), ['壹、', '一、', '(一)', '1.', '2.', '(二)', '1.', '二、', '(一)', '1.', '貳、', '一、']);
  assert.ok(records.every(item => item.formattedText === item.prefix + item.text));
});

test('legacy ordinary outline numbering aligns to the requested base and plain paragraphs are numbered there', () => {
  assert.equal(paragraphs.plainText('一、報告\n二、散會'), '壹、報告\n貳、散會');
  assert.equal(paragraphs.plainText('先說明背景\n再說明辦法', { baseLevel: 1 }), '  一、先說明背景\n  二、再說明辦法');
  assert.deepEqual(paragraphs.parse(['報告', '散會']).map(item => item.text), ['報告', '散會']);
});

test('fullwidth and traditional or simplified numbered prefixes use the same four output levels', () => {
  const records = paragraphs.parse('贰、報告\n二．子題\n（貳）項目\n１．細目\n２）舊子項\n（２）舊細目');
  assert.deepEqual(records.map(item => item.level), [0, 1, 2, 3, 2, 3]);
  assert.deepEqual(records.map(item => item.formattedText), ['壹、報告', '一、子題', '(一)項目', '1.細目', '(二)舊子項', '1.舊細目']);
});

test('indented unnumbered continuations and tracking evidence remain in their preceding paragraph', () => {
  const records = paragraphs.parse('壹、報告\n一、第一段\n  補充原文的續行\n上次會議字號：SC-1\n來源：人工輸入\n二、第二段');
  assert.equal(records.length, 3);
  assert.equal(records[1].text, '第一段\n補充原文的續行\n上次會議字號：SC-1\n來源：人工輸入');
  assert.equal(records[2].formattedText, '二、第二段');
});

test('plainText indentation is stable when parsed again and explicit child indentation retains its parent', () => {
  const input = '壹、主題\n  一、子題\n    (一)項目\n      1.細目\n        續行';
  const formatted = paragraphs.plainText(input);
  assert.equal(paragraphs.plainText(formatted), formatted);
  assert.equal(paragraphs.plainText(paragraphs.plainText('無\n略', { baseLevel: 1 }), { baseLevel: 1 }), '  一、無\n  二、略');
  assert.deepEqual(paragraphs.parse(paragraphs.plainText('第一案\n第二案', { baseLevel: 1 }).trim(), { baseLevel: 1 }).map(item => item.level), [1, 1]);
});

test('URLs and decimal values remain intact and are never mistaken for list markers', () => {
  const records = paragraphs.parse('說明\nhttps://example.test/a?amount=1.5\n1.5 公尺\n0.25 元\n版本 2.1');
  assert.equal(records[0].text, '說明\nhttps://example.test/a?amount=1.5');
  assert.equal(records[1].text, '1.5 公尺'); assert.equal(records[2].text, '0.25 元');
  assert.equal(paragraphs.parse('https://example.test/1.2')[0].formattedText, 'https://example.test/1.2');
});

test('empty inputs and empty numbered lines create no placeholder content', () => {
  for (const input of [undefined, null, '', ' \n\t\n　', [], '壹、\n一、']) {
    assert.deepEqual(paragraphs.parse(input), []); assert.equal(paragraphs.plainText(input), '');
  }
});

test('raw text is preserved without evaluation or HTML interpolation', () => {
  const text = '<script>globalThis.instructionExecuted = true</script>';
  assert.equal(paragraphs.parse(text)[0].text, text); assert.equal(globalThis.instructionExecuted, undefined);
});

test('browser UMD and Node consumers receive identical paragraph records', () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../document-paragraphs.js'), 'utf8'), context);
  const input = '壹、議程\n一、討論\n(一)提案\n1.資料';
  assert.deepEqual(JSON.parse(JSON.stringify(context.MeetingParagraphs.parse(input))), paragraphs.parse(input));
  assert.equal(context.MeetingParagraphs.plainText(input), paragraphs.plainText(input));
});
