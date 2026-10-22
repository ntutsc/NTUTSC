(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./document-paragraphs.js'));
  else root.MeetingCore = factory(root.MeetingParagraphs);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Paragraphs) {
  'use strict';

  function clean(value) {
    return value == null ? '' : String(value).replace(/^\uFEFF/, '').trim();
  }
  function normal(value) {
    return clean(value).normalize('NFKC');
  }
  function pad(value) { return String(value).padStart(2, '0'); }
  function field(object, keys) {
    for (const key of keys) if (object && clean(object[key])) return clean(object[key]);
    return '';
  }

  // Keep calendar dates separate from Date objects so a host timezone never shifts a meeting.
  function parseMeetingDateTime(dateInput, timeInput, calendar) {
    const errors = [];
    let chosen = calendar || 'auto';
    if (!['auto', 'gregorian', 'roc'].includes(chosen)) errors.push('請選擇自動辨識、西元或民國年。');
    let date = normal(dateInput).replace(/\s+/g, '');
    const explicit = /^(?:民國|中華民國)/.test(date) ? 'roc' : /^(?:西元|公元|AD|A\.D\.)/i.test(date) ? 'gregorian' : null;
    if (explicit && chosen !== 'auto' && explicit !== chosen) errors.push('日期前綴與選擇的曆法不一致。');
    date = date.replace(/^(?:中華民國|民國|西元|公元|A\.D\.|AD)/i, '');
    const match = date.match(/^(\d{1,4})(?:年|[-/.])(\d{1,2})(?:月|[-/.])(\d{1,2})日?$/);
    let year, month, day, detected;
    if (!match) errors.push('日期請輸入 2026/10/15 或民國115年10月15日。');
    else {
      const enteredYear = Number(match[1]);
      detected = explicit || (chosen === 'auto' ? (match[1].length <= 3 ? 'roc' : 'gregorian') : chosen);
      year = enteredYear + (detected === 'roc' ? 1911 : 0);
      month = Number(match[2]);
      day = Number(match[3]);
      if (enteredYear < 1 || year > 9999 || year < 1) errors.push('年份超出範圍；民國年從1年起算。');
      const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
      const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
      if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) errors.push('日期不存在，請檢查月份、日期或閏年。');
    }

    let time = normal(timeInput).replace(/\s+/g, '');
    const markers = time.match(/上午|下午|早上|晚上|凌晨|中午|午前|午後|A\.?M\.?|P\.?M\.?/ig) || [];
    let hour, minute, second = 0;
    if (markers.length > 1) errors.push('時間只能有一個上午／下午標記。');
    const marker = markers[0] ? markers[0].toLowerCase().replace(/\./g, '') : '';
    time = time.replace(/上午|下午|早上|晚上|凌晨|中午|午前|午後|A\.?M\.?|P\.?M\.?/ig, '');
    const timeMatch = time.match(/^(\d{1,2})(?:(?:[:時點])(\d{1,2})分?(?:(?:[:分])(\d{1,2})秒?)?|[時點])$/);
    if (!timeMatch) errors.push('時間請輸入 14:30、下午2:30 或 2:30 PM。');
    else {
      hour = Number(timeMatch[1]);
      minute = Number(timeMatch[2] || 0);
      second = Number(timeMatch[3] || 0);
      if (minute > 59 || second > 59) errors.push('分鐘及秒數必須介於00至59。');
      if (marker) {
        if (hour < 1 || hour > 12) errors.push('12小時制的時數必須介於1至12。');
        else if (marker === '中午') {
          if (hour !== 12) errors.push('中午請使用12點；其他時段請填上午或下午。');
        } else if (['pm', '下午', '午後'].includes(marker)) hour = hour % 12 + 12;
        else if (marker === '晚上') hour = hour === 12 ? 0 : hour + 12;
        else hour = hour % 12;
      } else if (hour > 23) errors.push('24小時制的時數必須介於00至23。');
    }
    if (errors.length) return { valid: false, errors };
    const isoDate = String(year).padStart(4, '0') + '-' + pad(month) + '-' + pad(day);
    const time24 = pad(hour) + ':' + pad(minute) + (second ? ':' + pad(second) : '');
    return {
      valid: true, errors: [], calendar: detected, year, month, day, hour, minute, second,
      isoDate, time24, isoLocal: isoDate + 'T' + time24,
      displayGregorian: year + '年' + month + '月' + day + '日 ' + time24,
      displayRoc: year > 1911 ? '民國' + (year - 1911) + '年' + month + '月' + day + '日 ' + time24 : '西元' + year + '年' + month + '月' + day + '日 ' + time24
    };
  }

  function readCsv(text, delimiter) {
    const rows = [];
    let row = [], cell = '', quoted = false, closed = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (char === '"') { quoted = false; closed = true; }
        else cell += char;
      } else if (char === delimiter) {
        row.push(cell.trim()); cell = ''; closed = false;
      } else if (char === '\n' || char === '\r') {
        row.push(cell.trim());
        if (row.some(Boolean)) rows.push(row);
        row = []; cell = ''; closed = false;
        if (char === '\r' && text[i + 1] === '\n') i++;
      } else if (char === '"') {
        if (cell.trim() || closed) throw new Error('CSV引號格式錯誤，請將含逗號的欄位完整以雙引號包住。');
        cell = ''; quoted = true;
      } else {
        if (closed && !/\s/.test(char)) throw new Error('CSV雙引號結束後出現多餘文字。');
        cell += char;
      }
    }
    if (quoted) throw new Error('CSV有未結束的雙引號。');
    row.push(cell.trim());
    if (row.some(Boolean)) rows.push(row);
    return rows;
  }

  const headers = {
    name: ['姓名', '名字', '人員', '與會人員', 'name', 'fullname', 'member'],
    role: ['職稱', '職務', '角色', '身分', '身份', 'role', 'title', 'position'],
    unit: ['單位', '部門', '組織', 'unit', 'department', 'organization'],
    className: ['班級', '系級', 'class', 'classname'],
    studentId: ['學號', 'studentid', 'studentnumber'],
    email: ['email', 'emailaddress', '電子郵件', '電子郵件信箱', '電子信箱', '郵件地址', '信箱', '電郵', 'mail'],
    category: ['類別', '出席類別', '出席身分', '人員類別', '出席列席', 'category', 'type', 'attendance']
  };
  function headerKey(value) {
    const label = normal(value).toLowerCase().replace(/[\s_()-]/g, '');
    return Object.keys(headers).find(key => headers[key].includes(label));
  }
  function categoryOf(value) {
    const label = normal(value).toLowerCase().replace(/\s/g, '');
    if (!label || ['present', 'attendee', 'participant', '出席', '出席人員', '與會', '與會人員', '成員'].includes(label)) return 'present';
    if (['observer', '列席', '列席人員', '旁聽'].includes(label)) return 'observer';
    if (['copy', 'cc', '副本', '副本人員', '知會'].includes(label)) return 'copy';
    if (['present_copy', '出席及副本', '出席兼副本', '出席與副本'].includes(label)) return 'present_copy';
    if (['custom', '自訂'].includes(label)) return 'custom';
    return null;
  }

  function parseRoster(textInput, extension) {
    const text = clean(textInput), participants = [], warnings = [], errors = [];
    if (!text) return { participants, warnings, errors: ['名冊內容為空白。'] };
    let ext = clean(extension || 'txt').toLowerCase().replace(/^\./, '');
    if (ext.includes('.')) ext = ext.slice(ext.lastIndexOf('.') + 1);
    const seen = new Set();
    function add(person, rowNumber) {
      const name = field(person, ['name', '姓名', '名字', '人員', '與會人員', 'fullName', 'member']);
      if (!name) { warnings.push('第' + rowNumber + '筆沒有姓名，已略過。'); return; }
      const role = field(person, ['role', '職稱', '職務', '角色', '身分', '身份', 'title', 'position']);
      const unit = field(person, ['unit', '單位', '部門', '組織', 'department', 'organization']);
      const className = field(person, ['className', '班級', '系級', 'class']);
      const studentId = field(person, ['studentId', '學號', 'studentNumber', 'studentid']);
      const email = field(person, ['email', 'e-mail', 'Email', 'E-mail', 'emailAddress', '電子郵件', '電子郵件信箱', '電子信箱', '郵件地址', '信箱', '電郵', 'mail']);
      const rawCategory = field(person, ['category', '類別', '出席類別', '出席身分', '人員類別', 'type', 'attendance']);
      const category = categoryOf(rawCategory) || 'present';
      if (rawCategory && !categoryOf(rawCategory)) warnings.push('第' + rowNumber + '筆類別「' + rawCategory + '」無法辨識，暫列出席，請核對。');
      const key = [name, unit, category].join('\u0000');
      if (seen.has(key)) { warnings.push('重複人員「' + name + '」已略過。'); return; }
      seen.add(key); participants.push({ name, role, unit, category, className, studentId, ...(category === 'custom' ? {customCategory:field(person,['customCategory','自訂類別','自訂出席別'])} : {}), ...(email ? { email } : {}) });
    }
    try {
      if (ext === 'json') {
        const parsed = JSON.parse(text);
        const people = Array.isArray(parsed) ? parsed : parsed && (parsed.participants || parsed.roster || parsed.members || parsed['名冊']);
        if (!Array.isArray(people)) throw new Error('JSON名冊必須為陣列，或含有participants陣列。');
        people.forEach((person, index) => {
          if (typeof person === 'string') add({ name: person }, index + 1);
          else if (person && typeof person === 'object' && !Array.isArray(person)) add(person, index + 1);
          else warnings.push('第' + (index + 1) + '筆不是姓名或人員資料，已略過。');
        });
      } else if (['csv', 'tsv'].includes(ext) || text.includes('\t')) {
        const rows = readCsv(text, ext === 'tsv' || (ext !== 'csv' && text.includes('\t')) ? '\t' : ',');
        if (!rows.length) throw new Error('名冊內容為空白。');
        const mapping = rows[0].map(headerKey);
        const hasHeader = mapping.includes('name');
        if (mapping.some(Boolean) && !hasHeader) throw new Error('名冊標題缺少「姓名」欄。');
        if (!hasHeader) warnings.push('未找到標題列，依序讀取為姓名、職稱、單位、類別。');
        rows.slice(hasHeader ? 1 : 0).forEach((row, index) => {
          const person = {};
          const keys = hasHeader ? mapping : ['name', 'role', 'unit', 'category'];
          keys.forEach((key, column) => { if (key) person[key] = row[column]; });
          add(person, index + (hasHeader ? 2 : 1));
        });
      } else if (ext === 'txt' || !ext) {
        let rowNumber = 0;
        text.split(/\r?\n/).forEach(line => {
          let value = clean(line), category = 'present';
          if (!value) return;
          const prefix = value.match(/^(出席(?:人員)?|列席(?:人員)?|副本(?:人員)?|知會)\s*[：:]\s*/);
          if (prefix) { category = categoryOf(prefix[1]); value = value.slice(prefix[0].length); }
          value.split(/[、,，;；]+/).map(clean).filter(Boolean).forEach(name => {
            add({ name, category }, ++rowNumber);
          });
        });
      } else throw new Error('僅支援CSV、TXT、TSV及JSON文字名冊。');
    } catch (error) {
      return { participants: [], warnings, errors: [error.message] };
    }
    if (!participants.length && !errors.length) errors.push('未讀取到有效姓名，請檢查名冊格式。');
    return { participants, warnings, errors };
  }

  function withoutListPrefix(line) {
    return line.replace(/^(?:[一二三四五六七八九十百]+[、.．]|\d+[、.．)]|[（(][一二三四五六七八九十\d]+[）)]|[-•●])\s*/, '');
  }

  function decisionMarker(line) {
    let marker = /決議(?:事項|結果)?\s*[：:]/.exec(line);
    if (!marker) marker = /決定\s*[：:]/.exec(line);
    if (!marker) {
      const content = withoutListPrefix(line);
      marker = /(?:^|[：:])\s*(?:(?:本會|本次會議|會議|大會|全體|主席)\s*)?決定\s*(?=由|將|採|於|在|以|不|維持|延後|取消|通過|委由|交由|暫緩|撤回)/.exec(content);
      if (marker) marker.index += line.length - content.length;
    }
    if (!marker) marker = /(?:本案|本議案|提案|議案|主席)?\s*(?:照案通過|修正後通過)/.exec(line);
    return marker;
  }

  function extractResolutions(transcript, sourceKind) {
    const lines = (transcript == null ? '' : String(transcript).replace(/^\uFEFF/, '')).split(/\r?\n/), found = [], seen = new Set();
    let pendingSection = false;
    const formalHeading = line => line.normalize('NFKC').match(/^[壹貳贰參叁肆伍陸陆柒捌玖拾佰仟]+[、.]\s*(.*)$/);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index].trim();
      if (!line) continue;
      const heading = formalHeading(line);
      if (heading) {
        const pendingHeading = /待(?:確認|确认)事項|未(?:確認|确认)|AI\s*未整理(?:的)?原文/i.test(heading[1]);
        // A normalized quote such as 「貳、主席：決議：…」 is still
        // pending source content, rather than a new confirmed section.
        if (pendingHeading) pendingSection = true;
        else if (!pendingSection || !/[：:]/.test(heading[1]) && !decisionMarker(heading[1])) pendingSection = false;
      }
      if (pendingSection) continue;
      const marker = decisionMarker(line);
      if (!marker) continue;
      const prefix = line.slice(0, marker.index);
      // Suggestions, questions and pending outcomes are not records of an adopted decision.
      if (/(?:建議|提議|希望|擬|假如|如果|是否|能否|尚未|未有|未能|沒有|無法|尚無|待)[^。；;]{0,24}$/.test(prefix) || /(?:未|不|無)$/.test(prefix)) continue;
      if (/[?？]$/.test(line)) continue;
      let text = /通過/.test(marker[0]) ? line.slice(marker.index).trim() : line.slice(marker.index + marker[0].length).trim();
      let sourceText = lines[index], last = index;
      {
        for (let next = index + 1; next < lines.length; next++) {
          const continued = lines[next].trim();
          if (!continued) { if (text) break; else continue; }
          if (formalHeading(continued)) break;
          // A new decision or a numbered section starts a new record, never a bullet continuation.
          if (decisionMarker(continued)) break;
          const content = withoutListPrefix(continued);
          if (/^(?:主席|紀錄人?|發言人)\s*[：:、.．]/.test(content) || /^(?:散會|討論|說明|提案|議程|臨時動議|附件|決議|會議基本資料|會議事由|會議大綱)/.test(content)) break;
          if (text && !/^(?:[一二三四五六七八九十百]+[、.．]|\d+[、.．)]|[（(][一二三四五六七八九十\d]+[）)]|[-•●])/.test(continued)) break;
          text += (text ? '\n' : '') + continued;
          sourceText += '\n' + lines[next]; last = next;
        }
      }
      if (!text || /^(?:尚未|未定|待確認|無|沒有)(?:[。.]|$)/.test(text)) continue;
      const key = text.replace(/\s+/g, ' ');
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ text, sourceLine: index + 1, sourceText, sourceKind: sourceKind || 'transcript', status: '待人工確認' });
      index = last;
    }
    return found;
  }

  function generateMinutes(data, transcript, resolutions) {
    data = data || {};
    const pick = keys => field(data, keys);
    let dateText = field(data, ['dateDisplay', 'displayDateTime']);
    if (!dateText) {
      const parsed = parseMeetingDateTime(field(data, ['meetingDate', 'date']), field(data, ['meetingTime', 'time']), data.calendar || 'auto');
      dateText = parsed.valid ? parsed.displayRoc + '（' + parsed.displayGregorian + '）' : '';
    }
    const people = Array.isArray(data.participants) ? data.participants : [];
    function names(category, keys) {
      const entries = [], seenNames = new Set();
      people.filter(person => (person.category || 'present') === category || person.category === 'present_copy' && ['present','copy'].includes(category) || person.category === 'custom' && category === 'present').forEach(person => {
        const name = clean(person.name); if (!name || seenNames.has(name)) return;
        seenNames.add(name); entries.push([clean(person.unit), clean(person.role), name].filter(Boolean).join(' '));
      });
      keys.forEach(key => {
        const manual = Array.isArray(data[key]) ? data[key] : clean(data[key]).split(/[、,，;；\r\n]+/);
        manual.map(clean).filter(Boolean).forEach(name => { if (!seenNames.has(name)) { seenNames.add(name); entries.push(name); } });
      });
      return entries.join('、');
    }
    const decisions = Array.isArray(resolutions) ? resolutions : extractResolutions(transcript);
    const decisionText = decisions.map((item, index) => {
      const body = clean(typeof item === 'string' ? item : item && item.text); if (!body) return '';
      const source = item && item.sourceLine ? (item.sourceKind === 'minutes' ? '會議紀錄' : '逐字稿') + '第' + item.sourceLine + '行' : item && item.origin === 'manual' ? '人工輸入' : '';
      return '  ' + chineseNumber(index + 1, false) + '、決議：' + body + (source ? '\n    來源：' + source : '');
    }).filter(Boolean).join('\n');
    const basic = [
      '時間：' + dateText, '地點：' + pick(['location', 'meetingLocation']), '主席：' + pick(['chair', 'chairperson']),
      '召集人：' + pick(['convener', 'organizer']), '紀錄：' + pick(['recorder', 'secretary']),
      '受邀出席名冊（實際出席待核對）：' + names('present', ['attendees', 'present']),
      '受邀列席名冊（實際列席待核對）：' + names('observer', ['observers']), '副本人員名冊：' + names('copy', ['copies', 'copyRecipients']),
      '實際出席人數：' + pick(['attendanceCount', 'actualCount'])
    ];
    return [
      [pick(['meetingName', 'name']), '會議紀錄（草稿）'].filter(Boolean).join(' '),
      '狀態：待人工核對。決議摘錄保留原文；討論紀要與逐字稿均須由紀錄人確認。',
      '壹、會議基本資料', compactConclusions(basic.join('\n')),
      '貳、會議事由', compactConclusions(pick(['reason', 'purpose', 'meetingReason'])),
      '參、會議大綱', compactConclusions(pick(['agenda', 'outline'])),
      '肆、討論紀要', '伍、決議摘錄', decisionText,
      '陸、散會時間', clean(data.adjournTime) ? compactConclusions('散會時間：' + clean(data.adjournTime)) : '',
      '附錄：逐字稿原文（待核對）', clean(transcript)
    ].filter(line => line !== '').join('\n');
  }

  function agendaTitles(input) {
    return Paragraphs.parse(input, { baseLevel: 0 }).filter(record => record.level === 0).map(record => record.text.split('\n')[0]);
  }
  function chineseNumber(value, formal) { return Paragraphs.chineseNumber(value, formal); }
  function compactConclusions(input) { return Paragraphs.plainText(input, { baseLevel: 1 }); }
  // The editable record contains agenda conclusions. The transcript remains in its own field.
  function generateTemplateMinutes(data, transcript, resolutions) {
    data = data || {};
    const titles = agendaTitles(data.outline);

    const notes = Array.isArray(data.agendaNotes) ? data.agendaNotes : [];
    const noteQueues = new Map();
    notes.forEach(item => { if (item && clean(item.title)) { const title = clean(item.title); if (!noteQueues.has(title)) noteQueues.set(title, []); noteQueues.get(title).push(item); } });
    const decisions = Array.isArray(resolutions) ? resolutions : extractResolutions(transcript);
    const result = [];
    for (let index = 0; index < titles.length; index++) {
      const title = titles[index];
      const note = noteQueues.get(title)?.shift();
      result.push(chineseNumber(index + 1, true) + '、' + title);
      if (note && clean(note.body)) result.push(compactConclusions(note.body));
      else if (/散會/.test(title) && clean(data.adjournTime)) {
        const parsed = parseMeetingDateTime('2000/01/01', data.adjournTime, 'gregorian');
        result.push(compactConclusions('散會時間：' + (parsed.valid ? parsed.time24 : clean(data.adjournTime))));
      }
    }
    const current = result.join('\n');
    const explicitDecisions = new Set(extractResolutions(current).map(item => clean(item.text).replace(/\s+/g, ' ')));
    const missing = decisions.filter(item => { const text = clean(typeof item === 'string' ? item : item && item.text); return text && !explicitDecisions.has(text.replace(/\s+/g, ' ')); });
    if (missing.length) {
      const decisionLines = [chineseNumber(titles.length + 1, true) + '、決議摘錄'];
      missing.forEach((item, index) => decisionLines.push('  ' + chineseNumber(index + 1, false) + '、決議：' + clean(typeof item === 'string' ? item : item.text)));
      // A meeting's closing section stays last, including when decisions came from speech.
      const closing = titles.findIndex(title => /散會/.test(title));
      if (closing >= 0 && closing === titles.length - 1) {
        const sectionStart = result.findIndex(line => line === chineseNumber(closing + 1, true) + '、' + titles[closing]);
        result.splice(sectionStart, 0, ...decisionLines);
        result[sectionStart] = chineseNumber(closing + 1, true) + '、決議摘錄';
        const last = sectionStart + decisionLines.length;
        result[last] = chineseNumber(closing + 2, true) + '、' + titles[closing];
      } else result.push(...decisionLines);
    }
    return result.join('\n');
  }

  function attachResolutionDetails(bodyInput, resolutions) {
    let body = clean(bodyInput);
    for (const item of Array.isArray(resolutions) ? resolutions : []) {
      if (!item || !clean(item.text)) continue;
      const previousReference = clean(item.previousMeetingReference).replace(/[\r\n]+/g, ' ');
      if (previousReference) {
        const position = body.indexOf(clean(item.text));
        if (position >= 0) {
          const lineEnd = body.indexOf('\n', position + clean(item.text).length);
          let insertion = lineEnd < 0 ? body.length : lineEnd;
          // Keep tracking information next to its own decision, including when
          // several decisions continue from the same previous meeting.
          let voteLine;
          while ((voteLine = body.slice(insertion).match(/^\r?\n[ \t]*(?:1\.\s*)?表決資料：[^\r\n]*/))) insertion += voteLine[0].length;
          const oldReference = body.slice(insertion).match(/^\r?\n[ \t]*上次會議字號：[^\r\n]*/);
          body = body.slice(0, insertion) + '\n上次會議字號：' + previousReference + body.slice(insertion + (oldReference ? oldReference[0].length : 0));
        }
      }
      const votes = clean(item.voteFor) || clean(item.voteAgainst);
      const outcome = ({ adopted: '照案通過', amended: '修正後通過', rejected: '不予通過', withdrawn: '撤案' })[item.outcome];
      if (!votes && !outcome && !clean(item.amendment)) continue;
      const facts = [];
      if (votes) facts.push([clean(item.voteFor) ? '同意 ' + clean(item.voteFor) + ' 人' : '', clean(item.voteAgainst) ? '不同意 ' + clean(item.voteAgainst) + ' 人' : ''].filter(Boolean).join('／'));
      if (outcome) facts.push('結果：' + outcome);
      if (clean(item.amendment)) facts.push('修正內容：' + clean(item.amendment).replace(/\r?\n+/g, '；'));
      const detail = '表決資料：' + facts.join('；');
      if (body.includes(detail)) continue;
      const position = body.indexOf(clean(item.text));
      if (position < 0) continue;
      const lineEnd = body.indexOf('\n', position + clean(item.text).length);
      const end = lineEnd < 0 ? body.length : lineEnd;
      body = body.slice(0, end) + '\n' + detail + body.slice(end);
    }
    return body;
  }

  return { parseMeetingDateTime, parseRoster, extractResolutions, generateMinutes, agendaTitles, compactConclusions, generateTemplateMinutes, attachResolutionDetails };
});
