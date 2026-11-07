/* Fill the six retained DOCX packages entirely inside the browser.
 * The editable body/header parts are changed; original tables, chrome and all
 * other package entries remain intact. JSZip (MIT) is vendored alongside this.
 */
(function (global) {
  'use strict';
  const NS = {
    w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
    a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
    pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
    rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
    ct: 'http://schemas.openxmlformats.org/package/2006/content-types',
    xml: 'http://www.w3.org/XML/1998/namespace'
  };
  const TYPES = { notice: '會議通知', signin: '會議簽到', establishment: '成會單', proposal: '提案單', resolutions: '決議單', minutes: '會議記錄' };
  const MAX_TEXT = 250000;
  const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const templateCache = new Map();
  const FIXED_DATE = new Date('2026-01-01T00:00:00Z');

  function text(value, fallback = '') {
    if (value == null || typeof value === 'object') return fallback;
    const s = String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF]/gu, '').trim();
    if (s.length > MAX_TEXT && Array.from(s).length > MAX_TEXT) throw new Error('單一欄位超過 250,000 字，請分次整理後再匯出；資料未被截短。');
    return s;
  }
  function field(data, ...names) {
    for (const name of names) { const v = text(data && data[name]); if (v) return v; }
    return '';
  }
  function children(node, prefix, name) {
    return Array.from(node ? node.childNodes : []).filter(n => n.nodeType === 1 && n.namespaceURI === NS[prefix] && n.localName === name);
  }
  function find(node, path) {
    for (const part of path.split('/')) {
      const [prefix, name] = part.split(':'); node = children(node, prefix, name)[0];
      if (!node) return null;
    }
    return node;
  }
  function descendants(node, prefix, name) { return Array.from(node.getElementsByTagNameNS(NS[prefix], name)); }
  function allElements(node) { return Array.from(node.getElementsByTagName('*')); }
  function attr(node, prefix, name, fallback = '') { return node && node.hasAttributeNS(NS[prefix], name) ? node.getAttributeNS(NS[prefix], name) : fallback; }
  function setAttr(node, prefix, name, value) { node.setAttributeNS(NS[prefix], prefix + ':' + name, String(value)); }
  function element(parent, prefix, name, attrs = {}, value) {
    const doc = parent.ownerDocument || parent;
    const n = doc.createElementNS(NS[prefix], prefix + ':' + name);
    for (const [key, v] of Object.entries(attrs)) n.setAttribute(key, String(v));
    if (value != null) n.textContent = String(value);
    parent.appendChild(n); return n;
  }
  function ensure(parent, prefix, name, first = false) {
    let n = children(parent, prefix, name)[0];
    if (!n) { n = element(parent, prefix, name); if (first) parent.insertBefore(n, parent.firstChild); }
    return n;
  }
  function remove(node) { if (node && node.parentNode) node.parentNode.removeChild(node); }
  function pText(p) { return descendants(p, 'w', 't').map(n => n.textContent || '').join(''); }
  function parseXml(xml) {
    const doc = new global.DOMParser().parseFromString(xml, 'application/xml');
    if (!doc.documentElement || doc.getElementsByTagName('parsererror').length) throw new Error('公版 XML 格式不正確，請重新載入網頁。');
    return doc.documentElement;
  }
  function xmlBytes(root) {
    return new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + new global.XMLSerializer().serializeToString(root));
  }
  function setParagraph(p, value) {
    const runs = children(p, 'w', 'r');
    const exemplar = runs.find(r => find(r, 'w:t')) || runs[0];
    let rpr = exemplar && find(exemplar, 'w:rPr'); rpr = rpr && rpr.cloneNode(true);
    for (const n of Array.from(p.childNodes)) if (!(n.nodeType === 1 && n.namespaceURI === NS.w && n.localName === 'pPr')) remove(n);
    const ppr = ensure(p, 'w', 'pPr', true);
    children(ppr, 'w', 'numPr').forEach(remove);
    setAttr(element(element(ppr, 'w', 'numPr'), 'w', 'numId'), 'w', 'val', '0');
    const style = find(ppr, 'w:pStyle'); if (style && attr(style, 'w', 'val').toLowerCase().startsWith('list')) remove(style);
    const run = element(p, 'w', 'r');
    if (rpr) run.appendChild(rpr); else rpr = element(run, 'w', 'rPr');
    const color = ensure(rpr, 'w', 'color'); setAttr(color, 'w', 'val', '000000');
    for (const key of ['themeColor', 'themeTint', 'themeShade']) color.removeAttributeNS(NS.w, key);
    text(value).split('\n').forEach((line, i) => {
      if (i) element(run, 'w', 'br');
      const t = element(run, 'w', 't', {}, line); setAttr(t, 'xml', 'space', 'preserve');
    });
    return p;
  }
  function patchHeaderParagraph(p, value) {
    const nodes = children(p, 'w', 'r').flatMap(r => children(r, 'w', 't'));
    if (!nodes.length) return;
    nodes[0].textContent = text(value); setAttr(nodes[0], 'xml', 'space', 'preserve');
    nodes.slice(1).forEach(n => { n.textContent = ''; });
  }
  function fillLabeledParagraph(p, label, value) {
    const nodes = children(p, 'w', 'r').flatMap(r => children(r, 'w', 't'));
    if (!nodes.map(n => n.textContent || '').join('').startsWith(label)) return setParagraph(p, label + value);
    let remaining = label.length, inserted = false;
    for (const node of nodes) {
      const current = node.textContent || '';
      if (remaining >= current.length) { remaining -= current.length; continue; }
      const prefix = current.slice(0, remaining); remaining = 0;
      node.textContent = prefix + (inserted ? '' : text(value)); setAttr(node, 'xml', 'space', 'preserve'); inserted = true;
      const color = find(node.parentNode, 'w:rPr/w:color');
      if (color) { setAttr(color, 'w', 'val', '000000'); for (const k of ['themeColor', 'themeTint', 'themeShade']) color.removeAttributeNS(NS.w, k); }
    }
    if (!inserted) element(element(p, 'w', 'r'), 'w', 't', {}, text(value));
    return p;
  }
  function setCell(cell, value) {
    const paras = children(cell, 'w', 'p');
    const first = paras[0] || element(cell, 'w', 'p'); setParagraph(first, value); paras.slice(1).forEach(remove); return first;
  }
  function rows(t) { return children(t, 'w', 'tr'); }
  function cells(r) { return children(r, 'w', 'tc'); }
  function slot(t, row, col, value) { return setCell(cells(rows(t)[row])[col], value); }
  function cellWidthTwips(cell) {
    const row = cell.parentNode, table = row.parentNode, grid = find(table, 'w:tblGrid');
    if (grid) {
      const widths = Array.from(grid.childNodes).filter(n => n.nodeType === 1).map(c => Number(attr(c, 'w', 'w', '0')));
      let start = 0;
      for (const c of cells(row)) {
        const span = Number(attr(find(c, 'w:tcPr/w:gridSpan'), 'w', 'val', '1'));
        if (c === cell) return widths.slice(start, start + span).reduce((a, b) => a + b, 0);
        start += span;
      }
    }
    const w = find(cell, 'w:tcPr/w:tcW'); return w && attr(w, 'w', 'type') === 'dxa' ? Number(attr(w, 'w', 'w', '2300')) : 2300;
  }
  function removeInstructions(root) {
    for (const n of allElements(root)) {
      if (n.localName === 'AlternateContent' && allElements(n).some(c => c.localName === 'txbxContent') || n.localName === 'pict' && allElements(n).some(c => c.localName === 'textbox')) remove(n);
    }
  }
  function participants(data) {
    const result = [], seen = new Set();
    const add = p => { const key = p.name + '\u0000' + p.category; if (!seen.has(key)) { result.push(p); seen.add(key); } };
    if (Array.isArray(data.participants)) {
      if (data.participants.length > 3000) throw new Error('名冊超過 3,000 人，請分次匯出；名冊未被截短。');
      for (const p of data.participants) if (p && typeof p === 'object' && !Array.isArray(p) && text(p.name)) {
        let category = text(p.category) || 'present'; category = ({ 出席: 'present', 受邀出席: 'present', 列席: 'observer', 受邀列席: 'observer', 副本: 'copy', '出席及副本': 'present_copy', 自訂: 'custom' })[category] || category;
        add({ ...p, name: text(p.name), category });
      }
    }
    for (const [key, category] of [['attendees', 'present'], ['observers', 'observer'], ['copyRecipients', 'copy']])
      for (const name of field(data, key).split(/[\n、,，;；]+/).map(s => s.trim()).filter(Boolean)) add({ name, category });
    return result;
  }
  function categoryLabel(p) { return p.category === 'custom' ? field(p, 'customCategory') || '自訂身分' : p.category === 'present_copy' ? '出席及副本' : p.category === 'observer' ? '列席' : p.category === 'copy' ? '副本' : ''; }
  function rosterText(data, category) { return participants(data).filter(p => p.category === category || category === 'copy' && p.copy === true || p.category === 'present_copy' && ['present', 'copy'].includes(category) || p.category === 'custom' && category === 'present').map(p => [p.category === 'custom' ? '（' + categoryLabel(p) + '）' : '', text(p.name)].filter(Boolean).join(' ')).join('、'); }
  function formatDate(value, calendar = 'auto') {
    value = text(value);
    const m = value.match(/^(?:民國|中華民國|西元)?\s*(\d{2,4})\s*[/年.\-]\s*(\d{1,2})\s*[/月.\-]\s*(\d{1,2})\s*日?$/);
    if (!m) return value;
    let [, y, month, day] = m.map(Number); if (calendar === 'gregorian' || calendar === 'ad' || y >= 1912) y -= 1911;
    const d = new Date(Date.UTC(y + 1911, month - 1, day));
    if (!(y >= 1 && y <= 999) || d.getUTCFullYear() !== y + 1911 || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return value;
    return `中華民國${y}年${String(month).padStart(2, '0')}月${String(day).padStart(2, '0')}日`;
  }
  function dateWeekday(value, calendar = 'auto') {
    const normalized = formatDate(value, calendar), m = normalized.match(/^中華民國(\d+)年(\d{2})月(\d{2})日$/);
    if (!m) return normalized;
    const d = new Date(Date.UTC(Number(m[1]) + 1911, Number(m[2]) - 1, Number(m[3])));
    return normalized + ' 星期' + '日一二三四五六'[d.getUTCDay()];
  }
  function formatTime(value) {
    const time = text(value), m = time.match(/^\s*(?:(上午|下午|中午|凌晨|晚上)\s*)?(\d{1,2})[:：](\d{1,2})\s*([aApP][mM])?\s*$/);
    if (!m) return time;
    let hour = Number(m[2]), minute = Number(m[3]);
    if (['下午', '中午', '晚上'].includes(m[1]) || (m[4] || '').toLowerCase() === 'pm') { if (hour < 1 || hour > 12) return time; hour = hour % 12 + 12; }
    else if (['上午', '凌晨'].includes(m[1]) || (m[4] || '').toLowerCase() === 'am') { if (hour < 1 || hour > 12) return time; hour %= 12; }
    return hour <= 23 && minute <= 59 ? `${String(hour).padStart(2, '0')}：${String(minute).padStart(2, '0')}` : time;
  }
  function datetimeLabel(data) { return field(data, 'dateTimeLabel') || [field(data, 'dateDisplay') || dateWeekday(data.date, data.calendar), formatTime(data.time)].filter(Boolean).join(' '); }
  function proposalDatetimeLabel(data) { return field(data, 'proposalDateTimeLabel') || [dateWeekday(data.proposalDate, data.proposalCalendar), formatTime(data.proposalTime)].filter(Boolean).join(' '); }
  function normalizeBodyTypography(root, kind) {
    const body = find(root, 'w:body'), title = children(body, 'w', 'p')[0], firstTable = children(body, 'w', 'tbl')[0];
    for (const run of descendants(body, 'w', 'r').filter(r => children(r, 'w', 't').length)) {
      if (run.parentNode === title) continue;
      const rpr = ensure(run, 'w', 'rPr', true), fonts = ensure(rpr, 'w', 'rFonts', true);
      for (const a of Array.from(fonts.attributes)) if (a.localName.endsWith('Theme')) fonts.removeAttributeNS(a.namespaceURI, a.localName);
      for (const a of ['ascii', 'hAnsi', 'cs']) setAttr(fonts, 'w', a, 'Times New Roman'); setAttr(fonts, 'w', 'eastAsia', '標楷體');
      if (kind === 'notice' && run.parentNode.parentNode === body) continue;
      let withinFirst = false; for (let p = run.parentNode; p; p = p.parentNode) if (p === firstTable) withinFirst = true;
      const size = kind === 'notice' || kind === 'signin' && withinFirst ? '28' : '24';
      for (const tag of ['sz', 'szCs']) setAttr(ensure(rpr, 'w', tag), 'w', 'val', size);
    }
  }
  function heavyOuterFrame(root) {
    const body=find(root,'w:body');
    for(const table of children(body,'w','tbl')){
      const borders=ensure(ensure(table,'w','tblPr',true),'w','tblBorders');
      const edge=(parent,side)=>{const b=ensure(parent,'w',side);for(const [key,value]of Object.entries({val:'single',sz:'18',space:'0',color:'000000'}))setAttr(b,'w',key,value);};
      for(const side of ['top','left','bottom','right'])edge(borders,side);
      const tableRows=rows(table);tableRows.forEach((row,ri)=>{const cs=cells(row);cs.forEach((cell,ci)=>{const sides=[];if(ri===0)sides.push('top');if(ri===tableRows.length-1)sides.push('bottom');if(ci===0)sides.push('left');if(ci===cs.length-1)sides.push('right');if(sides.length){const cb=ensure(ensure(cell,'w','tcPr',true),'w','tcBorders');sides.forEach(side=>edge(cb,side));}});});
    }
  }
  function preserveTableLayout(root) {
    // Automatic layout lets a long URL in one row steal the label columns
    // throughout the form. Retain the template grid instead of fitting content.
    for (const table of children(find(root, 'w:body'), 'w', 'tbl')) {
      setAttr(ensure(ensure(table, 'w', 'tblPr', true), 'w', 'tblLayout'), 'w', 'type', 'fixed');
      for (const cell of descendants(table, 'w', 'tc')) {
        children(find(cell, 'w:tcPr'), 'w', 'noWrap').forEach(remove);
        for (const paragraph of children(cell, 'w', 'p')) setAttr(ensure(ensure(paragraph, 'w', 'pPr', true), 'w', 'wordWrap'), 'w', 'val', '1');
      }
    }
  }
  function appendDocumentParagraphs(cell, exemplar, value, baseLevel = 0) {
    for (const record of global.MeetingParagraphs.parse(text(value), { baseLevel })) {
      const p = exemplar.cloneNode(true); setParagraph(p, record.formattedText); const ppr = find(p, 'w:pPr');
      remove(find(ppr, 'w:pStyle')); children(ppr, 'w', 'ind').forEach(remove);
      const indent = element(ppr, 'w', 'ind');
      setAttr(indent, 'w', 'left', 360 + record.level * 360); if (record.prefix) setAttr(indent, 'w', 'hanging', 360);
      const spacing = ensure(ppr, 'w', 'spacing'); setAttr(spacing, 'w', 'before', '0'); setAttr(spacing, 'w', 'after', '0'); cell.appendChild(p);
    }
  }
  function paragraphSlot(table, row, col, value, baseLevel = 0) {
    const cell = cells(rows(table)[row])[col], p = children(cell, 'w', 'p')[0] || element(cell, 'w', 'p'), exemplar = p.cloneNode(true);
    setCell(cell, '');
    if (!text(value)) return;
    remove(children(cell, 'w', 'p')[0]); appendDocumentParagraphs(cell, exemplar, value, baseLevel);
  }
  function attachmentText(data) { return (Array.isArray(data.attachments) ? data.attachments : []).filter(a => a && typeof a === 'object').map(a => [field(a, 'name'), field(a, 'purpose')].filter(Boolean).join('：')).filter(Boolean).join('\n'); }
  function decisions(data) {
    if (!Array.isArray(data.resolutions)) return '';
    if (data.resolutions.length > 1000) throw new Error('決議超過 1,000 筆，請分次匯出；決議未被截短。');
    const value = data.resolutions.map((item, i) => {
      const object = item && typeof item === 'object' && !Array.isArray(item); let value = object ? field(item, 'text') : text(item);
      if (!value) return '';
      const status = object ? field(item, 'status') : '', statusLabel = ({ confirmed: '已確認', 'in-progress': '辦理中', completed: '已完成', cancelled: '已取消' })[status] || '';
      const details = [];
      if (object) {
        if (field(item, 'previousMeetingReference')) details.push('上次會議字號：' + field(item, 'previousMeetingReference'));
        const votes = [field(item, 'voteFor') ? '同意' + field(item, 'voteFor') + '人' : '', field(item, 'voteAgainst') ? '不同意' + field(item, 'voteAgainst') + '人' : ''].filter(Boolean);
        if (votes.length) details.push(votes.join('／'));
        const outcome = ({ adopted: '照案通過', amended: '修正後通過', rejected: '不予通過', withdrawn: '撤案' })[field(item, 'outcome')];
        if (outcome) details.push(outcome + (field(item, 'outcome') === 'amended' && field(item, 'amendment') ? '（修正內容：' + field(item, 'amendment') + '）' : ''));
        if (field(item, 'owner')) details.push('承辦：' + field(item, 'owner')); if (field(item, 'dueDate')) details.push('期限：' + field(item, 'dueDate'));
      }
      if (statusLabel) details.push('狀態：' + statusLabel);
      if (details.length) value += '\n  ' + details.join('；'); return `${i + 1}. ${value}`;
    }).filter(Boolean).join('\n');
    return global.MeetingParagraphs.parse(value, { baseLevel: 1 }).map(record => record.formattedText.replace(/\n/g, '\n  ')).join('\n');
  }
  function minutesBody(data) {
    let result = field(data, 'minutesBody', 'minutesText', 'minutes') || field(data, 'outline');
    const ds = decisions(data), rs = Array.isArray(data.resolutions) ? data.resolutions : [];
    if (ds && !rs.filter(d => d && typeof d === 'object' && field(d, 'text')).every(d => result.includes(field(d, 'text')))) result += (result ? '\n\n' : '') + '決議\n' + ds;
    if (field(data, 'adjournTime') && !/散會時間\s*[:：]/.test(result)) result += (result ? '\n' : '') + '散會時間：' + formatTime(data.adjournTime);
    return result;
  }
  function fill(root, kind, data) {
    removeInstructions(root);
    const body = find(root, 'w:body'), tables = children(body, 'w', 'tbl'); let table = tables[0];
    const name = field(data, 'meetingName'), code = field(data, 'reference', 'documentNo', 'meetingCode', 'referenceNo');
    const when = datetimeLabel(data), present = rosterText(data, 'present'), observers = rosterText(data, 'observer'), signatures = {};
    if (kind === 'notice') {
      const ps = children(body, 'w', 'p');
      fillLabeledParagraph(ps[1], '受文者：', field(data, 'recipient')||'同出席者');
      fillLabeledParagraph(ps[3], '發文日期：', formatDate(field(data, 'issueDate')));
      fillLabeledParagraph(ps[4], '發文字號：', field(data, 'issueNumber') || (code ? `北科大學字第 ${code} 號` : ''));
      fillLabeledParagraph(ps[5], '速別：', field(data, 'priority')); fillLabeledParagraph(ps[6], '附件：', attachmentText(data));
      const values = [name, field(data, 'reason'), code, when, field(data, 'location'), field(data, 'chair'), field(data, 'recorder'), present, observers, rosterText(data, 'copy'), field(data, 'noticeNotes', 'notes')];
      values.forEach((v, ri) => { const p = slot(table, ri, 1, v); if (ri === 5 || ri === 6) signatures[ri === 5 ? 'chair' : 'recorder'] = p; });
    } else if (kind === 'establishment') {
      const mk = field(data, 'meetingKind'); ['大會', '常會', '例會', '委員會議', '臨時會'].forEach((label, i) => slot(table, 0, i + 1, (mk === label || mk === label + '議' ? '☑' : '□') + label));
      slot(table, 1, 1, when.replace(/星期[一二三四五六日天]\s*/g, '').replace('中華民國', '').trim()); slot(table, 1, 3, field(data, 'location'));
      const values = [name, field(data, 'reason'), code, field(data, 'convener'), field(data, 'chair'), field(data, 'recorder'), field(data, 'coSigners'), present, observers, field(data, 'outline')];
      values.forEach((v, i) => i === 9 ? paragraphSlot(table, i + 2, 1, v) : slot(table, i + 2, 1, v));
      for (let i = 1; i <= 3; i++) signatures['cosigner' + i] = find(cells(rows(table)[8])[1], 'w:p');
      for (const [role, col] of [['convener', 1], ['procedure', 3], ['chair', 5]]) signatures[role] = find(cells(rows(table)[12])[col], 'w:p');
    } else if (kind === 'signin') {
      [name, when, field(data, 'location'), field(data, 'chair')].forEach((v, ri) => { const p = slot(table, ri, 1, v); if (ri === 3) signatures.chair = p; });
      table = tables[1]; const people = participants(data).filter(p => p.category !== 'copy'), exemplar = rows(table).slice(-1)[0].cloneNode(true);
      while (rows(table).length - 1 < people.length) table.appendChild(exemplar.cloneNode(true));
      ensure(ensure(rows(table)[0], 'w', 'trPr', true), 'w', 'tblHeader');
      rows(table).slice(1).forEach((row, i) => {
        ensure(ensure(row, 'w', 'trPr', true), 'w', 'cantSplit');
        const p = people[i] || {}, note = p.name ? [categoryLabel(p), field(p, 'role', 'unit')].filter(Boolean).join('、') : '';
        const values = [String(i + 1), field(p, 'className', 'class'), field(p, 'studentId', 'studentID', 'idNumber'), field(p, 'name'), '：', '', note];
        cells(row).forEach((cell, j) => setCell(cell, values[j]));
      });
    } else if (kind === 'proposal' || kind === 'resolutions') {
      slot(table, 0, 1, name); let start;
      if (kind === 'proposal') {
        [field(data, 'proposalAuthor'), field(data, 'coSigners'), proposalDatetimeLabel(data)].forEach((v, i) => slot(table, i + 1, 1, v));
        slot(table, 6, 0, field(data, 'previousCode', 'trackingCode')); slot(table, 6, 1, field(data, 'nextCode')); start = 7;
        for (let i = 1; i <= 3; i++) signatures['cosigner' + i] = find(cells(rows(table)[2])[1], 'w:p');
      } else {
        [code, field(data, 'chair'), field(data, 'recorder'), field(data, 'expectedCount'), field(data, 'attendanceCount', 'actualCount')].forEach((v, col) => slot(table, 2, col, v));
        slot(table, 5, 0, field(data, 'previousCode', 'trackingCode')); slot(table, 5, 1, field(data, 'nextCode')); start = 6;
      }
      let discussion = field(data, 'discussion'); const attachments = attachmentText(data); if (attachments) discussion += (discussion ? '\n' : '') + attachments;
      [field(data, 'proposalUnit'), field(data, 'subject'), field(data, 'explanation'), discussion, field(data, 'proposalMethod')].forEach((v, i) => i >= 2 ? paragraphSlot(table, start + i, 1, v, 1) : slot(table, start + i, 1, v));
      if (kind === 'resolutions') paragraphSlot(table, 11, 1, decisions(data), 1);
      for (const [role, col] of [['proposer', 1], ['procedure', 3], ['chair', 5]]) signatures[role] = find(cells(rows(table)[12])[col], 'w:p');
    } else if (kind === 'minutes') {
      let attendee = field(data, 'actualAttendees') || (field(data, 'attendanceCount', 'actualCount') ? '' : present); const observer = field(data, 'actualObservers') || observers; if (observer) attendee += (attendee ? '\n' : '') + '列席：' + observer;
      const countValues = [field(data, 'expectedCount'), field(data, 'attendanceCount', 'actualCount'), field(data, 'absentCount')];
      const counts = countValues.some(Boolean) ? countValues.join(' / ') : '';
      const values = [name, field(data, 'meetingKind'), when, field(data, 'location'), field(data, 'convener'), field(data, 'chair'), field(data, 'recorder'), attendee, counts];
      values.forEach((v, i) => slot(table, i, 1, v));
      const cell = cells(rows(table)[9])[0], ps = children(cell, 'w', 'p'), exemplar = (ps[1] || ps[0]).cloneNode(true);
      setCell(cell, '會議內容：'); appendDocumentParagraphs(cell, exemplar, minutesBody(data));
      const extra = values.reduce((sum, v) => sum + (v.match(/\n/g) || []).length, 0), h = find(rows(table)[9], 'w:trPr/w:trHeight');
      if (h && extra) setAttr(h, 'w', 'val', Math.max(1600, Number(attr(h, 'w', 'val', '8328')) - extra * 360 - 300));
      for (const [role, col] of [['recorder', 2], ['secretary', 4], ['chair', 6]]) signatures[role] = find(cells(rows(table)[10])[col], 'w:p');
    }
    if (['establishment', 'proposal', 'resolutions', 'minutes'].includes(kind)) {
      for (const [role, paragraph] of Object.entries(signatures)) if (!role.startsWith('cosigner')) setParagraph(paragraph, '');
    }
    return signatures;
  }
  function number(value, fallback, low, high) { const n = value == null || value === '' ? fallback : Number(value); return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback; }
  function imageInfo(url) {
    const m = url.match(/^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\r\n]+)$/i); if (!m) throw new Error('電子印章須使用 PNG 或 JPEG 圖片。');
    let raw; try { raw = Uint8Array.from(global.atob(m[2]), c => c.charCodeAt(0)); } catch (_) { throw new Error('電子印章圖片的 Base64 資料無效。'); }
    if (raw.length > 8 * 1024 * 1024) throw new Error('單張電子印章圖片不可超過 8 MB。');
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength); let width = 0, height = 0, ext;
    if (m[1].toLowerCase() === 'png') {
      if (raw.length < 24 || ![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => raw[i] === v)) throw new Error('PNG 電子印章格式不正確。');
      width = view.getUint32(16); height = view.getUint32(20); ext = 'png';
    } else {
      if (raw[0] !== 255 || raw[1] !== 216) throw new Error('JPEG 電子印章格式不正確。');
      let pos = 2;
      while (pos + 4 < raw.length) {
        if (raw[pos] !== 255) { pos++; continue; }
        const marker = raw[pos + 1]; pos += 2;
        if ([216, 217].includes(marker) || marker >= 208 && marker <= 215) continue;
        const length = view.getUint16(pos);
        if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
          if (pos + 7 > raw.length) break; height = view.getUint16(pos + 3); width = view.getUint16(pos + 5); break;
        }
        if (length < 2) break; pos += length;
      }
      ext = 'jpeg';
    }
    if (width <= 0 || height <= 0 || width * height > 100000000) throw new Error('電子印章圖片尺寸無效。');
    return { raw, ext, width, height };
  }
  function stampDrawing(doc, rid, stamp, width, height, id, signature, baseX, cosigner) {
    const w = Math.round(number(stamp.widthMm, 25, 5, 90) * 36000), h = Math.round(w * height / width);
    const x = Math.round(number(stamp.offsetX, 0, -200, 200) * 36000) + baseX;
    const y = Math.round(number(stamp.offsetY, 0, -200, 200) * 36000) + (cosigner ? 6 * 36000 : -(signature ? h - 8 * 36000 : 8 * 36000));
    const holder = doc.createElement('holder'), drawing = element(holder, 'w', 'drawing');
    const anchor = element(drawing, 'wp', 'anchor', { distT: 0, distB: 0, distL: 0, distR: 0, simplePos: 0, relativeHeight: 251659264 + id, behindDoc: 0, locked: 0, layoutInCell: 1, allowOverlap: 1 });
    element(anchor, 'wp', 'simplePos', { x: 0, y: 0 });
    element(element(anchor, 'wp', 'positionH', { relativeFrom: 'character' }), 'wp', 'posOffset', {}, x);
    element(element(anchor, 'wp', 'positionV', { relativeFrom: 'paragraph' }), 'wp', 'posOffset', {}, y);
    element(anchor, 'wp', 'extent', { cx: w, cy: h }); element(anchor, 'wp', 'effectExtent', { l: 0, t: 0, r: 0, b: 0 }); element(anchor, 'wp', 'wrapNone');
    element(anchor, 'wp', 'docPr', { id, name: '電子印章 ' + text(stamp.role), descr: '使用者上傳的電子印章圖片' });
    element(element(anchor, 'wp', 'cNvGraphicFramePr'), 'a', 'graphicFrameLocks', { noChangeAspect: 1 });
    const gd = element(element(anchor, 'a', 'graphic'), 'a', 'graphicData', { uri: NS.pic }), pic = element(gd, 'pic', 'pic'), nv = element(pic, 'pic', 'nvPicPr');
    element(nv, 'pic', 'cNvPr', { id, name: '電子印章' }); element(nv, 'pic', 'cNvPicPr');
    const bf = element(pic, 'pic', 'blipFill'), blip = element(bf, 'a', 'blip'); setAttr(blip, 'r', 'embed', rid);
    const opacity = number(stamp.opacity, 1, 0, 1); if (opacity < 1) element(blip, 'a', 'alphaModFix', { amt: Math.round(opacity * 100000) });
    element(element(bf, 'a', 'stretch'), 'a', 'fillRect');
    const sp = element(pic, 'pic', 'spPr'), xf = element(sp, 'a', 'xfrm', { rot: Math.round(number(stamp.rotation, 0, -360, 360) * 60000) });
    element(xf, 'a', 'off', { x: 0, y: 0 }); element(xf, 'a', 'ext', { cx: w, cy: h }); element(element(sp, 'a', 'prstGeom', { prst: 'rect' }), 'a', 'avLst');
    return drawing;
  }
  async function addStamps(zip, root, kind, data, signatures) {
    if (!Array.isArray(data.stamps)) return;
    if (data.stamps.length > 100) throw new Error('電子印章超過 100 張，請分次匯出；印章未被截短。');
    const relPath = 'word/_rels/document.xml.rels', rels = parseXml(await zip.file(relPath).async('string')), content = parseXml(await zip.file('[Content_Types].xml').async('string'));
    const used = new Set(Array.from(rels.childNodes).filter(n => n.nodeType === 1).map(n => n.getAttribute('Id'))), prepared = new Set();
    let id = Math.max(10000, ...descendants(root, 'wp', 'docPr').map(n => Number(n.getAttribute('id')) || 0)) + 1, changed = false;
    for (let i = 0; i < data.stamps.length; i++) {
      let stamp = data.stamps[i]; if (!stamp || typeof stamp !== 'object' || Array.isArray(stamp) || stamp.enabled === false) continue;
      const targets = stamp.documents == null ? stamp.docTypes : stamp.documents;
      if (Array.isArray(targets) && (!targets.length || !targets.includes(kind) && !targets.includes('all'))) continue;
      let role = field(stamp, 'role'); if (role === 'program') role = 'procedure';
      if (!signatures[role]) continue;
      const url = field(stamp, 'dataUrl', 'processedDataUrl', 'image'); if (!url) continue;
      if(/^cosigner/.test(stamp.role||''))continue;
      const info = imageInfo(url), digest = await global.crypto.subtle.digest('SHA-256', info.raw);
      const sha = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
      let filename = `meeting_stamp_${i + 1}_${sha}.${info.ext}`; while (zip.file('word/media/' + filename)) filename = 'x_' + filename;
      zip.file('word/media/' + filename, info.raw, { date: FIXED_DATE, createFolders: false });
      let rid = 'rIdMeetingStamp' + (i + 1); while (used.has(rid)) rid += 'x'; used.add(rid);
      element(rels, 'rel', 'Relationship', { Id: rid, Type: NS.r + '/image', Target: 'media/' + filename });
      if (!Array.from(content.childNodes).some(n => n.nodeType === 1 && n.getAttribute('Extension') === info.ext)) element(content, 'ct', 'Default', { Extension: info.ext, ContentType: info.ext === 'png' ? 'image/png' : 'image/jpeg' });
      const p = signatures[role], cosigner = role.startsWith('cosigner'), signature = ['establishment', 'proposal', 'resolutions', 'minutes'].includes(kind); let baseX;
      if (cosigner) {
        const cell = p.parentNode, cellpr = ensure(cell, 'w', 'tcPr', true), available = cellWidthTwips(cell) * 635;
        const width = Math.round(number(stamp.widthMm, 18, 5, 90) * 36000);
        baseX = Math.max(0, Math.round(available * (Number(role.slice(-1)) - .5) / 3 - width / 2) - 108 * 635);
        setAttr(ensure(ensure(p, 'w', 'pPr', true), 'w', 'jc'), 'w', 'val', 'left'); setAttr(ensure(cellpr, 'w', 'vAlign'), 'w', 'val', 'top');
        const h = ensure(ensure(cell.parentNode, 'w', 'trPr', true), 'w', 'trHeight'); setAttr(h, 'w', 'val', Math.max(1701, Number(attr(h, 'w', 'val', '0')))); setAttr(h, 'w', 'hRule', 'atLeast');
      } else if (signature) {
        if (!prepared.has(role)) { setParagraph(p, ''); prepared.add(role); }
        setAttr(ensure(ensure(p, 'w', 'pPr', true), 'w', 'jc'), 'w', 'val', 'left');
        const width = Math.round(number(stamp.widthMm, 25, 5, 90) * 36000); baseX = Math.max(0, Math.floor((cellWidthTwips(p.parentNode) * 635 - width) / 2) - 108 * 635);
      } else baseX = (role === 'chair' ? 100 : 128) * 36000;
      if (cosigner && !text(stamp.widthMm)) stamp = { ...stamp, widthMm: 18 };
      const run = p.ownerDocument.createElementNS(NS.w, 'w:r'); run.appendChild(stampDrawing(p.ownerDocument, rid, stamp, info.width, info.height, id++, signature, baseX, cosigner));
      const ppr = find(p, 'w:pPr'); p.insertBefore(run, ppr ? ppr.nextSibling : p.firstChild); changed = true;
    }
    if (changed) { zip.file(relPath, xmlBytes(rels), { date: FIXED_DATE, createFolders: false }); zip.file('[Content_Types].xml', xmlBytes(content), { date: FIXED_DATE, createFolders: false }); }
  }
  async function templateBytes(kind) {
    if (!templateCache.has(kind)) {
      const task = (async () => {
        const url = new URL('templates/' + kind + '.docx', global.document.baseURI);
        if (url.origin !== global.location.origin) throw new Error('公版必須由同一個網站載入。');
        const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 30000);
        try {
          const response = await global.fetch(url.href, { credentials: 'same-origin', signal: controller.signal });
          if (!response.ok) throw new Error('無法載入「' + TYPES[kind] + '」公版，請確認網路連線後重試。');
          return new Uint8Array(await response.arrayBuffer());
        }
        catch (error) { if (error.name === 'AbortError') throw new Error('載入公版逾時，請確認網路連線後重試。'); throw error; }
        finally { clearTimeout(timeout); }
      })();
      templateCache.set(kind, task); task.catch(() => templateCache.delete(kind));
    }
    return templateCache.get(kind);
  }
  async function repeatRealHeader(zip, root, data) {
    const relPath = 'word/_rels/document.xml.rels', rels = parseXml(await zip.file(relPath).async('string'));
    const relationships = Array.from(rels.childNodes).filter(n => n.nodeType === 1);
    const headers = relationships.filter(n => n.getAttribute('Type') === NS.r + '/header');
    let relationship, header, path;
    // Retain the populated original header including its table, typography,
    // watermark and image relationships. Some originals have empty first/even
    // header parts; all page variants must instead reference the populated part.
    for (const rel of headers) {
      const target = rel.getAttribute('Target');
      const candidate = target.startsWith('/') ? target.slice(1) : 'word/' + target;
      if (!/^word\/header\d+\.xml$/.test(candidate) || !zip.file(candidate)) continue;
      const parsed = parseXml(await zip.file(candidate).async('string'));
      if (pText(parsed).includes('國立臺北科技大學') && children(parsed, 'w', 'tbl').length) { relationship = rel; header = parsed; path = candidate; break; }
    }
    if (!header) {
      let index = 1; while (zip.file('word/header' + index + '.xml')) index++;
      path = 'word/header' + index + '.xml'; header = parseXml('<w:hdr xmlns:w="' + NS.w + '" xmlns:r="' + NS.r + '"></w:hdr>');
      let rid = 'rIdMeetingHeader'; while (relationships.some(n => n.getAttribute('Id') === rid)) rid += 'x';
      relationship = element(rels, 'rel', 'Relationship', { Id: rid, Type: NS.r + '/header', Target: 'header' + index + '.xml' });
      const table = element(header, 'w', 'tbl'), tablePr = element(table, 'w', 'tblPr');
      const tableW = element(tablePr, 'w', 'tblW'); setAttr(tableW, 'w', 'w', '5000'); setAttr(tableW, 'w', 'type', 'pct');
      const grid = element(table, 'w', 'tblGrid'); for (let i = 0; i < 2; i++) setAttr(element(grid, 'w', 'gridCol'), 'w', 'w', '5208');
      const row = element(table, 'w', 'tr');
      for (let i = 0; i < 2; i++) {
        const cell = element(row, 'w', 'tc'), paragraph = element(cell, 'w', 'p'); setParagraph(paragraph, '');
        if (i) setAttr(ensure(ensure(paragraph, 'w', 'pPr', true), 'w', 'jc'), 'w', 'val', 'right');
      }
      const p = element(header, 'w', 'p'); setParagraph(p, ''); setAttr(ensure(ensure(p, 'w', 'pPr', true), 'w', 'jc'), 'w', 'val', 'right');
      const content = parseXml(await zip.file('[Content_Types].xml').async('string'));
      element(content, 'ct', 'Override', { PartName: '/' + path, ContentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml' });
      zip.file('[Content_Types].xml', xmlBytes(content), { date: FIXED_DATE, createFolders: false });
    }
    const firstRow = rows(children(header, 'w', 'tbl')[0])[0], headerCells = cells(firstRow);
    patchHeaderParagraph(children(headerCells[0], 'w', 'p')[0], global.MeetingForm?global.MeetingForm.headerTitle(data):field(data,'headerTitle'));
    patchHeaderParagraph(children(headerCells[1], 'w', 'p')[0], '國立臺北科技大學-學生議會');
    const code = field(data, 'reference', 'documentNo', 'meetingCode', 'referenceNo');
    let numberP = children(header, 'w', 'p').find(p => /議.*SC|SC\s*-/.test(pText(p)));
    if (!numberP) numberP = children(header, 'w', 'p').slice(-1)[0] || element(header, 'w', 'p');
    // Only text nodes are patched: floating background image runs stay intact.
    if (descendants(numberP, 'w', 't').length) patchHeaderParagraph(numberP, code ? '議' + code + '號' : '');
    else setParagraph(numberP, code ? '議' + code + '號' : '');
    setAttr(ensure(ensure(numberP, 'w', 'pPr', true), 'w', 'jc'), 'w', 'val', 'right');
    const headerRefs = { default: relationship.getAttribute('Id') };
    const content = parseXml(await zip.file('[Content_Types].xml').async('string'));
    const originalRelations = zip.file('word/_rels/' + path.split('/').pop() + '.rels');
    // Word normalizes a shared first/even/default part inconsistently. Separate
    // parts preserve the identical content and the image links on every page.
    for (const variant of ['first', 'even']) {
      let index = 1; while (zip.file('word/header' + index + '.xml')) index++;
      const copyPath = 'word/header' + index + '.xml';
      let rid = 'rIdMeetingHeader' + variant; while (Array.from(rels.childNodes).some(n => n.nodeType === 1 && n.getAttribute('Id') === rid)) rid += 'x';
      element(rels, 'rel', 'Relationship', { Id: rid, Type: NS.r + '/header', Target: 'header' + index + '.xml' });
      headerRefs[variant] = rid;
      zip.file(copyPath, xmlBytes(header), { date: FIXED_DATE, createFolders: false });
      if (originalRelations) zip.file('word/_rels/header' + index + '.xml.rels', await originalRelations.async('uint8array'), { date: FIXED_DATE, createFolders: false });
      element(content, 'ct', 'Override', { PartName: '/' + copyPath, ContentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml' });
    }
    for (const section of descendants(root, 'w', 'sectPr')) {
      children(section, 'w', 'headerReference').forEach(remove);
      const firstNonHeader = section.firstChild;
      for (const variant of ['default', 'first', 'even']) {
        const ref = section.ownerDocument.createElementNS(NS.w, 'w:headerReference');
        setAttr(ref, 'w', 'type', variant); setAttr(ref, 'r', 'id', headerRefs[variant]); section.insertBefore(ref, firstNonHeader);
      }
    }
    // Remove only a complete duplicate header at the very beginning of a body.
    // The institution's document title is a different paragraph and is retained.
    const body = find(root, 'w:body'), start = Array.from(body.childNodes).find(n => n.nodeType === 1);
    const compact = value => text(value).replace(/\s+/g, '');
    const expected = compact(field(data, 'headerTitle') + '國立臺北科技大學-學生議會' + (code ? '議' + code + '號' : ''));
    if (start && ['p', 'tbl'].includes(start.localName) && compact(pText(start)) === expected) remove(start);
    zip.file(path, xmlBytes(header), { date: FIXED_DATE, createFolders: false });
    zip.file('[Content_Types].xml', xmlBytes(content), { date: FIXED_DATE, createFolders: false });
    zip.file(relPath, xmlBytes(rels), { date: FIXED_DATE, createFolders: false });
  }
  async function enforceTypeface(zip) {
    for (const entry of Object.values(zip.files).filter(file => !file.dir && /^word\/(?:document|header\d+|footer\d+|styles|stylesWithEffects|numbering)\.xml$/.test(file.name))) {
      const part = parseXml(await entry.async('string'));
      for (const run of descendants(part, 'w', 'r').filter(run => descendants(run, 'w', 't').length || descendants(run, 'w', 'instrText').length)) ensure(ensure(run, 'w', 'rPr', true), 'w', 'rFonts', true);
      for (const fonts of descendants(part, 'w', 'rFonts')) {
        for (const a of Array.from(fonts.attributes)) if (a.localName.endsWith('Theme')) fonts.removeAttributeNS(a.namespaceURI, a.localName);
        for (const a of ['ascii','hAnsi','cs']) setAttr(fonts, 'w', a, 'Times New Roman');
        setAttr(fonts, 'w', 'eastAsia', '標楷體');
      }
      zip.file(entry.name, xmlBytes(part), { date: FIXED_DATE, createFolders: false });
    }
  }
  async function generateDocx(kind, data) {
    const zip = await global.JSZip.loadAsync(await templateBytes(kind));
    const root = parseXml(await zip.file('word/document.xml').async('string'));
    await repeatRealHeader(zip, root, data); const signatures = fill(root, kind, data);
    normalizeBodyTypography(root, kind); preserveTableLayout(root); heavyOuterFrame(root); await addStamps(zip, root, kind, data, signatures); zip.file('word/document.xml', xmlBytes(root), { date: FIXED_DATE, createFolders: false });
    await enforceTypeface(zip);
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  }
  function available() { return !!(global.JSZip && global.MeetingParagraphs && global.MeetingParagraphs.parse && global.DOMParser && global.XMLSerializer && global.crypto && global.crypto.subtle && global.fetch); }
  async function generate(kind, data) {
    if (!available()) throw new Error('此瀏覽器尚未支援公版 Word 匯出，請以新版 Chrome、Edge、Firefox 或 Safari 開啟此網站。');
    if (kind !== 'all' && !Object.hasOwn(TYPES, kind)) throw new Error('未知文件種類：' + String(kind));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('會議資料必須是 JSON 物件。');
    if (kind !== 'all') return new Blob([await generateDocx(kind, data)], { type: DOCX_MIME });
    const zip = new global.JSZip(), name = (field(data, 'meetingName') || '未命名會議').replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').slice(0, 90);
    for (const [type, label] of Object.entries(TYPES)) zip.file(`${name}_${label}.docx`, await generateDocx(type, data), { date: FIXED_DATE });
    return new Blob([await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })], { type: 'application/zip' });
  }
  global.MeetingNativeDocx = Object.freeze({ available, generate });
})(typeof window !== 'undefined' ? window : globalThis);
