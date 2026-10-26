const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { environment, sample, TYPES, PNG } = require('./native-docx-fixtures.cjs');
const JSZip = require('../vendor/jszip.min.js');

async function packageOf(blob) { return JSZip.loadAsync(await blob.arrayBuffer()); }

test('all six Word documents explicitly bind body, header, footer and style fonts without theme substitution', async () => {
  const { api, context } = environment(), ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  for (const kind of TYPES) {
    const zip=await packageOf(await api.generate(kind,sample()));let count=0;
    for(const part of Object.values(zip.files).filter(f=>!f.dir&&/^word\/(?:document|header\d+|footer\d+|styles|stylesWithEffects|numbering)\.xml$/.test(f.name))){
      const doc=new context.DOMParser().parseFromString(await part.async('string'),'application/xml');
      for(const run of Array.from(doc.getElementsByTagNameNS(ns,'r'))){
        if(!run.getElementsByTagNameNS(ns,'t').length&&!run.getElementsByTagNameNS(ns,'instrText').length)continue;
        assert.ok(run.getElementsByTagNameNS(ns,'rFonts').length,kind+' '+part.name);
      }
      for(const font of Array.from(doc.getElementsByTagNameNS(ns,'rFonts'))){
        for(const attr of ['ascii','hAnsi','cs'])assert.equal(font.getAttributeNS(ns,attr),'Times New Roman',kind+' '+part.name);
        assert.equal(font.getAttributeNS(ns,'eastAsia'),'標楷體');
        assert.ok(!Array.from(font.attributes).some(a=>a.localName.endsWith('Theme')));count++;
      }
    }
    assert.ok(count>20,kind);
  }
});

test('browser exporter downloads blank templates only and reuses the cached blank template', async () => {
  const { api, requests } = environment(); assert.equal(api.available(), true);
  const data = sample(), before = JSON.stringify(data);
  const first = await api.generate('notice', data);
  assert.equal(first.type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  const second = await api.generate('notice', { ...data, meetingName: '另一場私人會議' });
  assert.equal(requests.length, 1); assert.match(requests[0].href, /\/templates\/notice\.docx$/);
  assert.equal(requests[0].options.body, undefined); assert.equal(requests[0].options.method, undefined);
  assert.equal(JSON.stringify(data), before, 'Export must not alter editable meeting data');
  const value = await (await packageOf(second)).file('word/document.xml').async('string');
  assert.match(value, /另一場私人會議/); assert.doesNotMatch(value, /115年10月第一次學權常會/);
});

test('unsupported browsers and invalid document/input requests report a readable error', async () => {
  const { api } = environment({ DOMParser: undefined }); assert.equal(api.available(), false);
  await assert.rejects(api.generate('notice', {}), /新版 Chrome/);
  const supported = environment().api;
  await assert.rejects(supported.generate('invalid', {}), /未知文件種類/);
  await assert.rejects(supported.generate('minutes', []), /JSON 物件/);
  await assert.rejects(supported.generate('minutes', null), /JSON 物件/);
});

test('network errors do not poison the cached blank template and no meeting body is submitted', async () => {
  let tries = 0;
  const { api } = environment({ fetch: async (href, options) => {
    assert.equal(options.body, undefined); assert.equal(options.method, undefined); tries++;
    if (tries === 1) return { ok: false };
    const bytes = fs.readFileSync(path.join(__dirname, '../templates/notice.docx'));
    return { ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  } });
  await assert.rejects(api.generate('notice', sample()), /無法載入/);
  await api.generate('notice', sample()); assert.equal(tries, 2);
});

test('an external base URL cannot redirect blank-template fetching or receive meeting data', async () => {
  const { api, requests } = environment({ document: { baseURI: 'https://unexpected.example.test/' } });
  await assert.rejects(api.generate('notice', sample()), /同一個網站/); assert.equal(requests.length, 0);
});

test('validation refuses oversized fields/rosters/decisions/stamps without silent truncation', async () => {
  const { api } = environment();
  await assert.rejects(api.generate('minutes', { minutesBody: '長'.repeat(250001) }), /未被截短/);
  await assert.rejects(api.generate('signin', { participants: Array(3001).fill({ name: '委員' }) }), /3,000 人/);
  await assert.rejects(api.generate('resolutions', { resolutions: Array(1001).fill({ text: '決議' }) }), /1,000 筆/);
  await assert.rejects(api.generate('notice', { stamps: Array(101).fill({}) }), /100 張/);
});

test('stamp selection, disabled images and malformed image input are handled without inserting placeholders', async () => {
  const { api } = environment();
  const data = { ...sample(), stamps: [
    { dataUrl: 'invalid', role: 'chair', documents: ['minutes'] },
    { dataUrl: 'invalid', role: 'chair', documents: [] },
    { dataUrl: 'invalid', role: 'chair', enabled: false },
    { dataUrl: PNG, role: 'chair', documents: ['notice'], opacity: .7 }
  ] };
  const zip = await packageOf(await api.generate('notice', data));
  assert.equal(Object.keys(zip.files).filter(n => n.includes('meeting_stamp_')).length, 1);
  assert.match(await zip.file('word/document.xml').async('string'), /alphaModFix/);
  await assert.rejects(api.generate('notice', { stamps: [{ role: 'chair', dataUrl: 'invalid' }] }), /PNG 或 JPEG/);
  await assert.rejects(api.generate('notice', { stamps: [{ role: 'chair', dataUrl: 'data:image/png;base64,YWJjZA==' }] }), /PNG 電子印章格式不正確/);
});

test('all documents are bundled with safe filenames and six genuine original-template DOCX packages', async () => {
  const { api, requests } = environment();
  const blob = await api.generate('all', { ...sample(), meetingName: '../會議:測試/名稱' }); assert.equal(blob.type, 'application/zip');
  const zip = await packageOf(blob), names = Object.keys(zip.files); assert.equal(names.length, 6); assert.equal(requests.length, 6);
  for (const name of names) {
    assert.doesNotMatch(name, /[/:\\]/); const doc = await JSZip.loadAsync(await zip.file(name).async('uint8array'));
    assert.ok(doc.file('word/document.xml')); assert.ok(doc.file('[Content_Types].xml'));
  }
});

test('edited text safely stays text and XML-illegal control characters are removed', async () => {
  const { api } = environment();
  const zip = await packageOf(await api.generate('notice', { meetingName: '<script>&私人\u0000會議</script>' }));
  const body = await zip.file('word/document.xml').async('string');
  assert.match(body, /&lt;script&gt;&amp;私人會議&lt;\/script&gt;/); assert.doesNotMatch(body, /\u0000/);
});

test('tracked decisions retain separate previous meeting references safely in resolutions and minutes fallback', async () => {
  const { api, context } = environment();
  const data = {
    reference: 'SC-CURRENT', previousCode: 'PROPOSAL-PREVIOUS',
    resolutions: [
      { text: '追蹤第一案', previousMeetingReference: 'SC-220014', owner: '秘書' },
      { text: '追蹤第二案', previousMeetingReference: '<script>&\u0000字號</script>' },
      { text: '無上次字號的案' }
    ]
  };
  for (const kind of ['resolutions', 'minutes']) {
    const zip = await packageOf(await api.generate(kind, data));
    const xml = await zip.file('word/document.xml').async('string');
    const text = new context.DOMParser().parseFromString(xml, 'application/xml').documentElement.textContent;
    assert.match(text, /上次會議字號：SC-220014；承辦：秘書/);
    assert.ok(text.includes('上次會議字號：<script>&字號</script>'));
    assert.equal((text.match(/上次會議字號：/g) || []).length, 2);
    assert.doesNotMatch(xml, /<script>|\u0000/);
    assert.ok(!text.includes('上次會議字號：SC-CURRENT'));
    assert.ok(!text.includes('上次會議字號：PROPOSAL-PREVIOUS'));
    const blankZip = await packageOf(await api.generate(kind, { ...data, resolutions: [{ text: '舊案', previousMeetingReference: '   ' }] }));
    assert.doesNotMatch(await blankZip.file('word/document.xml').async('string'), /上次會議字號：/);
  }
});

async function documentOf(api, kind, data = {}) {
  const zip = await packageOf(await api.generate(kind, data));
  const { DOMParser } = environment().context;
  return new DOMParser().parseFromString(await zip.file('word/document.xml').async('string'), 'application/xml');
}
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const wordText = element => Array.from(element.getElementsByTagNameNS(W, 't')).map(node => node.textContent).join('');
const direct = (element, name) => Array.from(element.childNodes).filter(node => node.namespaceURI === W && node.localName === name);
const bodyTable = doc => direct(direct(doc.documentElement, 'body')[0], 'tbl')[0];
const cellAt = (table, row, col) => direct(direct(table, 'tr')[row], 'tc')[col];

test('long links and rosters cannot resize any retained form column or split a sign-in record', async()=>{
  const {api,context}=environment();
  for(const kind of TYPES){
    const data={...sample(),discussion:'https://example.test/'+('LongUnbrokenReference'.repeat(20))};
    const doc=await documentOf(api,kind,data),original=new context.DOMParser().parseFromString(await(await JSZip.loadAsync(fs.readFileSync(path.join(__dirname,'../templates/'+kind+'.docx')))).file('word/document.xml').async('string'),'application/xml');
    const tables=direct(direct(doc.documentElement,'body')[0],'tbl'),oldTables=direct(direct(original.documentElement,'body')[0],'tbl');
    for(let i=0;i<tables.length;i++){
      const pr=direct(tables[i],'tblPr')[0];assert.equal(direct(pr,'tblLayout')[0].getAttributeNS(W,'type'),'fixed',kind);
      assert.equal(direct(tables[i],'tblGrid')[0].toString(),direct(oldTables[i],'tblGrid')[0].toString(),kind+': exact original column grid');
      assert.equal(direct(pr,'tblW')[0].toString(),direct(direct(oldTables[i],'tblPr')[0],'tblW')[0].toString(),kind+': exact original table width');
    }
    if(kind==='signin')for(const row of direct(tables[1],'tr').slice(1))assert.equal(direct(direct(row,'trPr')[0],'cantSplit').length,1);
  }
});

test('all six Word packages bind real default, first and even page headers to the retained populated header', async () => {
  const { api, context } = environment();
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  for (const kind of TYPES) {
    const zip = await packageOf(await api.generate(kind, { ...sample(), headerTitle: '115年學權委員會', reference: 'SC-210014' }));
    const parse = xml => new context.DOMParser().parseFromString(xml, 'application/xml');
    const doc = parse(await zip.file('word/document.xml').async('string'));
    const rels = parse(await zip.file('word/_rels/document.xml.rels').async('string'));
    const sections = Array.from(doc.getElementsByTagNameNS(W, 'sectPr'));
    for (const section of sections) {
      const refs = direct(section, 'headerReference');
      assert.deepEqual(refs.map(ref => ref.getAttributeNS(W, 'type')).sort(), ['default', 'even', 'first']);
      assert.equal(new Set(refs.map(ref => ref.getAttributeNS(R, 'id'))).size, 3, kind + ': Word page variants use separate populated header parts');
      for (const ref of refs) {
      const rid = ref.getAttributeNS(R, 'id');
      const rel = Array.from(rels.documentElement.childNodes).find(node => node.nodeType === 1 && node.getAttribute('Id') === rid);
      assert.equal(rel.getAttribute('Type'), R + '/header');
      const headerXml = await zip.file('word/' + rel.getAttribute('Target')).async('string');
      const header = parse(headerXml), label = wordText(header.documentElement);
      assert.ok(label.includes('115年學權委員會'), kind);
      assert.ok(label.includes('國立臺北科技大學-學生議會'), kind);
      assert.ok(label.includes('議SC-210014號'), kind);
      assert.doesNotMatch(label, /114XX|SC-1900/);
      assert.ok(header.getElementsByTagNameNS(W, 'tbl').length, kind + ': original header table remains');
      assert.match(headerXml, /WordPictureWatermark|imagedata/, kind + ': original watermark remains');
      }
    }
    const body = direct(doc.documentElement, 'body')[0];
    assert.ok(wordText(direct(body, 'p')[0]).includes('國立臺北科技大學-學生議會'), 'Original document title remains');
    assert.ok(!wordText(body).includes('115年學權委員會'), 'Header is not duplicated in document body');
  }
});

test('removes only an exact duplicate header inserted at the beginning of a retained Word body', async () => {
  const headerText = '115年學權委員會國立臺北科技大學-學生議會議SC-210014號';
  const { api } = environment({ fetch: async () => {
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(__dirname, '../templates/notice.docx')));
    const xml = await zip.file('word/document.xml').async('string');
    zip.file('word/document.xml', xml.replace('<w:body>', '<w:body><w:p><w:r><w:t>' + headerText + '</w:t></w:r></w:p>'));
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    return { ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  } });
  const doc = await documentOf(api, 'notice', { ...sample(), reference: 'SC-210014' });
  const body = direct(doc.documentElement, 'body')[0];
  assert.doesNotMatch(wordText(body), /115年學權委員會/);
  assert.match(wordText(direct(body, 'p')[0]), /國立臺北科技大學-學生議會 會議通知/);
  assert.match(wordText(body), /受文者：各委員/);
});

test('combined present/copy and custom invitation categories retain their meaning without implying actual attendance', async () => {
  const { api } = environment();
  const data = { participants: [
    { name: '雙重甲', category: 'present_copy' },
    { name: '顧問乙', category: 'custom', customCategory: '法律顧問' },
    { name: '僅副本丙', category: 'copy' }
  ] };
  const notice = await documentOf(api, 'notice', data), table = bodyTable(notice);
  assert.match(wordText(cellAt(table, 7, 1)), /雙重甲/);
  assert.match(wordText(cellAt(table, 7, 1)), /（法律顧問） 顧問乙/);
  assert.equal(wordText(cellAt(table, 9, 1)), '雙重甲、僅副本丙');
  const signin = await documentOf(api, 'signin', data), signBody = wordText(signin.documentElement);
  assert.match(signBody, /雙重甲.*出席及副本/);
  assert.match(signBody, /顧問乙.*法律顧問/);
  assert.doesNotMatch(signBody, /僅副本丙/);
  const minutes = await documentOf(api, 'minutes', data);
  assert.equal(wordText(cellAt(bodyTable(minutes), 7, 1)), '', 'Invited categories never fill actual attendance');
});

test('all unfilled export fields stay empty without inserted placeholders or signature instructions', async () => {
  const { api } = environment();
  for (const kind of TYPES) {
    const doc = await documentOf(api, kind), text = wordText(doc.documentElement);
    assert.doesNotMatch(text, /待填|待確認|待人工確認|待簽到|未提供|無資料|簽章日期|簽章與日期|同出席者|北科大學自/);
    assert.match(text, /國立臺北科技大學/);
    assert.ok(bodyTable(doc), 'Original template form table remains');
  }
  const notice = await documentOf(api, 'notice', { recipient: '同出席者', issueNumber: '使用者自訂字號' });
  assert.match(wordText(notice.documentElement), /受文者：同出席者/);
  assert.match(wordText(notice.documentElement), /發文字號：使用者自訂字號/);
});

test('actual placeholder-like user text remains while empty attendance and partial vote data stay blank', async () => {
  const { api } = environment();
  const literal = '待確認／待填寫／未提供／無資料，是本案實際引用內容';
  const minuteDoc = await documentOf(api, 'minutes', { meetingName: literal, actualObservers: '列席甲', attendanceCount: 0 });
  const table = bodyTable(minuteDoc);
  assert.equal(wordText(cellAt(table, 0, 1)), literal);
  assert.equal(wordText(cellAt(table, 7, 1)), '列席：列席甲');
  assert.equal(wordText(cellAt(table, 8, 1)), '/ 0 /');
  const resolutionDoc = await documentOf(api, 'resolutions', { resolutions: [{ text: '保留原案', voteFor: '0', outcome: 'amended', status: 'pending' }] });
  const resolutionText = wordText(cellAt(bodyTable(resolutionDoc), 11, 1));
  assert.match(resolutionText, /同意0人/);
  assert.match(resolutionText, /修正後通過/);
  assert.doesNotMatch(resolutionText, /待確認|待人工確認|不同意|修正內容/);
  const proposal = await documentOf(api, 'proposal', { headerTitle: '這是頁首，不是未填的提案單位' });
  assert.equal(wordText(cellAt(bodyTable(proposal), 7, 1)), '');
});

test('cosigner stamps leave the absent name blank and retain explicit names when provided', async () => {
  const { api } = environment();
  for (const [kind, row] of [['establishment', 8], ['proposal', 2]]) {
    const stamps = [1, 2, 3].map(index => ({ role: 'cosigner' + index, dataUrl: PNG, documents: [kind] }));
    const doc = await documentOf(api, kind, { stamps });
    const cell = cellAt(bodyTable(doc), row, 1);
    assert.equal(wordText(cell), '');
    assert.equal(cell.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing', 'anchor').length, 3);
    const named = await documentOf(api, kind, { stamps, coSigners: '連署甲、連署乙、連署丙' });
    assert.equal(wordText(cellAt(bodyTable(named), row, 1)), '連署甲、連署乙、連署丙');
  }
});

test('minutes and outline share canonical four-level numbering with parent resets and Word hanging indents', async () => {
  const { api } = environment();
  const input = '壹、主席致詞\n一、報告事項\n1)工作項目\n(1)第一細項\n(2)第二細項\n二、討論事項\n1)第二項工作\n(1)新細項\n貳、散會';
  const expected = ['壹、主席致詞', '一、報告事項', '(一)工作項目', '1.第一細項', '2.第二細項', '二、討論事項', '(一)第二項工作', '1.新細項', '貳、散會'];
  for (const [kind, data, row, col] of [['minutes', { minutesBody: input }, 9, 0], ['establishment', { outline: input }, 11, 1]]) {
    const doc = await documentOf(api, kind, data), cell = cellAt(bodyTable(doc), row, col);
    const paragraphs = direct(cell, 'p').filter(p => wordText(p) !== '會議內容：');
    assert.deepEqual(paragraphs.map(wordText), expected);
    assert.deepEqual(paragraphs.map(p => Number(p.getElementsByTagNameNS(W, 'ind')[0].getAttributeNS(W, 'left'))), [360,720,1080,1440,1440,720,1080,1440,360]);
    assert.ok(paragraphs.every(p => p.getElementsByTagNameNS(W, 'ind')[0].getAttributeNS(W, 'hanging') === '360'));
  }
});

test('proposal paragraphs and tracked decision metadata use the same hierarchy without numbering continuation lines', async () => {
  const { api } = environment();
  const doc = await documentOf(api, 'proposal', {
    explanation: '說明第一點\n說明第二點',
    discussion: '一、參考文件\nhttps://example.com/doc\n二、其他資料',
    proposalMethod: '一、送審\n(一)確認資料\n1.辦理期限'
  });
  const table = bodyTable(doc);
  assert.deepEqual(direct(cellAt(table, 9, 1), 'p').map(wordText), ['一、說明第一點', '二、說明第二點']);
  assert.deepEqual(direct(cellAt(table, 10, 1), 'p').map(wordText), ['一、參考文件https://example.com/doc', '二、其他資料']);
  assert.deepEqual(direct(cellAt(table, 11, 1), 'p').map(wordText), ['一、送審', '(一)確認資料', '1.辦理期限']);
  const resolutions = await documentOf(api, 'resolutions', { resolutions: [{ text: '追蹤事項', previousMeetingReference: 'SC-220014', owner: '秘書' }] });
  const decisionParagraphs = direct(cellAt(bodyTable(resolutions), 11, 1), 'p');
  assert.equal(decisionParagraphs.length, 1);
  assert.equal(wordText(decisionParagraphs[0]), '一、追蹤事項上次會議字號：SC-220014；承辦：秘書');
  const multiple = await documentOf(api, 'resolutions', { resolutions: [{ text: '第一案', owner: '秘書' }, { text: '第二案', owner: '主席' }] });
  const multipleParagraphs = direct(cellAt(bodyTable(multiple), 11, 1), 'p');
  assert.deepEqual(multipleParagraphs.map(wordText), ['一、第一案承辦：秘書', '二、第二案承辦：主席']);
  assert.deepEqual(multipleParagraphs.map(p => p.getElementsByTagNameNS(W, 'ind')[0].getAttributeNS(W, 'left')), ['720', '720']);
});
