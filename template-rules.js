(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.MeetingTemplateRules = factory(root.MeetingCore);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';

  // These reminders describe the six supplied templates. They are not a quorum
  // calculation, a legal interpretation, or a gate that prevents draft exports.
  var guidance = [
    { id: 'notice', label: '會議通知', items: [
      '會議名稱請先向程序主委確認；會議事由與成會單使用相同內容。',
      '發文日期獨立填寫，未填時留空。公版註記發文日參照提案日，填妥後請核對；速別可依開會日與發文日的日曆天差建議，7 天邊界請按單位規定確認。',
      '使用 24 小時制，個位數日期與時間補 0；通知正文為 14pt，中文標楷體，英文 Arial。',
      '受文者同出席者；出席、列席與副本分開填寫，附件列出當次會議資料。'
    ] },
    { id: 'signin', label: '會議簽到表', items: [
      '保留序、班級、學號、姓名、簽到時間、簽到及備註欄，清除公版範例姓名。',
      '日期與時間使用 24 小時制並補 0，中文標楷體，英文與數字 Arial。',
      '簽到時間與簽名由實際簽到資料填寫；受邀名冊不能直接視為實際出席。',
      '會議名稱請向程序主委確認。'
    ] },
    { id: 'establishment', label: '成會單', items: [
      '填寫會議類型、完整地點、開會事由、召集人、主席、紀錄人與會議大綱。開會時間使用 24 小時制。',
      '公版註記需至少三位連署人，並簽章；各份資料的蓋章或簽章方式須統一。這是公版填寫提示，不是自動成會門檻判定。',
      '公版說明：開會前向程序主委取得字號，再依單位流程提交電子檔與蓋章紙本。產生器僅提供文件，不會申請字號或送件。',
      '簽章欄為召集人、程序委員會主委及議長，均須保留日期；正文為 12pt，中文標楷體，英文 Arial。',
      '大會關係全體學生權益與義務；常會由各主委或部長召開；例會為議會例行會議；委員會議由主任委員召集；臨時會處理重大或特殊事項。'
    ] },
    { id: 'proposal', label: '提案單', items: [
      '提案主旨寫明事項與提請討論單位；說明列點概述，討論資料列出名稱或網址，辦法填寫本案後續作為。',
      '公版註記需至少三位連署人並簽章，各份資料的蓋章或簽章方式須統一。',
      '首次會議之前次議案編碼填「無」；非首次填前一次議案編碼。後次議案編碼待下次會議成會後手填。',
      '提案日期使用 24 小時制；提案人、程序委員會主委及議長簽章並保留日期。正文為 12pt，中文標楷體，英文 Arial。'
    ] },
    { id: 'resolutions', label: '決議單', items: [
      '提案主旨、說明、討論資料、辦法及追蹤編碼與提案單保持一致，另填寫會議決議。',
      '決議依會議紀錄填寫同意與不同意人數及通過、修正後通過、不予通過或撤案；修正後通過須記錄修正內容，沒有填寫的欄位在文件中留空。',
      '應到與實到依實際簽到及人工核對結果填寫；不由受邀名冊推定實際人數。',
      '後次議案編碼待下次會議成會後手填；簽章欄為提案人、程序委員會主委及議長。'
    ] },
    { id: 'minutes', label: '會議紀錄', items: [
      '目前產出採〔壹、〕〔一、〕〔(一)〕〔1.〕四層編號並逐層縮排；未填內容留空。若要明確記錄「無／略」，請自行填寫。',
      '使用可理解的書面語，轉錄稿與自動摘取的決議須人工核對。',
      '應到為議員加會議紀錄人員，以列印簽到表的總人數核對；實到為會後簽到總人數（含電腦與手寫）；缺席為應出席而未出席的人數。',
      '日期與時間使用 24 小時制並補 0。正文為 12pt，中文標楷體，英文 Arial。',
      '保留審核簽章處，以及會議紀錄、秘書長與議長簽章和日期。'
    ] }
  ];
  var allDocuments = guidance.map(function (item) { return item.id; });
  var sourceNames = { notice: '會議通知', signin: '會議簽到', establishment: '成會單', proposal: '提案單', resolutions: '決議單', minutes: '會議記錄' };
  var sources = guidance.map(function (item) {
    var base = '會議六寶公版/SC-1900xx 114年 會議名稱 ' + sourceNames[item.id];
    return { id: item.id, docx: base + '.docx', pdf: base + '.pdf' };
  });
  var signatureRoles = {
    establishment: ['convener', 'procedure', 'chair'],
    proposal: ['proposer', 'procedure', 'chair'],
    resolutions: ['proposer', 'procedure', 'chair'],
    minutes: ['recorder', 'secretary', 'chair']
  };
  var roleLabels = { convener: '召集人', procedure: '程序委員會主委', chair: '議長', proposer: '提案人', recorder: '會議紀錄', secretary: '秘書長' };
  var documentLabels = {};
  guidance.forEach(function (item) { documentLabels[item.id] = item.label; });

  function text(value) { return value == null ? '' : String(value).normalize('NFKC').trim(); }
  function pick(data, keys) {
    for (var i = 0; i < keys.length; i++) if (text(data[keys[i]])) return data[keys[i]];
    return '';
  }
  function names(value) {
    var entries = Array.isArray(value) ? value : text(value).split(/[、,，;；\r\n]+/);
    return entries.map(function (entry) { return text(entry && typeof entry === 'object' ? entry.name : entry); }).filter(Boolean);
  }
  function uniqueNames(value) { return Array.from(new Set(names(value))); }
  function parts(year, month, day) {
    var leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    var lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (![year, month, day].every(Number.isInteger) || year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > lengths[month - 1]) return null;
    var before = year - 1;
    var ordinal = 365 * before + Math.floor(before / 4) - Math.floor(before / 100) + Math.floor(before / 400) + day;
    for (var i = 0; i < month - 1; i++) ordinal += lengths[i];
    return { year: year, month: month, day: day, ordinal: ordinal };
  }
  function parseDate(value, calendar) {
    if (value && typeof value === 'object') {
      if (value.valid === false) return null;
      if (value.isoDate || value.isoLocal) return parseDate(value.isoDate || value.isoLocal, 'gregorian');
      return parts(Number(value.year), Number(value.month), Number(value.day));
    }
    var input = text(value).replace(/\s+/g, '');
    // Accept a date with an optional time suffix from the canonical dateTime.
    var match = input.match(/^((?:中華民國|民國|西元|公元|A\.D\.|AD)?\d{1,4}(?:年|[-/.])\d{1,2}(?:月|[-/.])\d{1,2}日?)(?:T\d{2}:\d{2}(?::\d{2})?)?$/i);
    if (!match) return null;
    input = match[1];
    if (core && typeof core.parseMeetingDateTime === 'function') {
      var parsed = core.parseMeetingDateTime(input, '00:00', calendar || 'auto');
      return parsed.valid ? parts(parsed.year, parsed.month, parsed.day) : null;
    }
    var explicit = /^(?:中華民國|民國)/.test(input) ? 'roc' : /^(?:西元|公元|A\.D\.|AD)/i.test(input) ? 'gregorian' : '';
    var selected = calendar || 'auto';
    if (!['auto', 'roc', 'gregorian'].includes(selected) || (explicit && selected !== 'auto' && explicit !== selected)) return null;
    var numbers = input.replace(/^(?:中華民國|民國|西元|公元|A\.D\.|AD)/i, '').match(/^(\d{1,4})(?:年|[-/.])(\d{1,2})(?:月|[-/.])(\d{1,2})日?$/);
    var isRoc = (explicit || (selected === 'auto' ? (numbers[1].length <= 3 ? 'roc' : 'gregorian') : selected)) === 'roc';
    if (Number(numbers[1]) < 1) return null;
    return parts(Number(numbers[1]) + (isRoc ? 1911 : 0), Number(numbers[2]), Number(numbers[3]));
  }
  function meetingDate(data) {
    var input = pick(data, ['date', 'meetingDate']);
    return input ? parseDate(input, data.calendar || 'auto') : parseDate(data.dateTime || data.parsedDateTime);
  }
  function issueDate(data) { return parseDate(pick(data, ['issueDate', 'proposalDate']), 'auto'); }
  function suggestPriority(data) {
    data = data || {};
    var meeting = meetingDate(data), issued = issueDate(data);
    if (!meeting || !issued) return null;
    var days = meeting.ordinal - issued.ordinal;
    if (days < 0) return null;
    var value = days <= 7 ? '急件' : '普通件';
    return { value: value, days: days, reason: '開會日與' + (text(data.issueDate) ? '發文日' : '提案日') + '相隔 ' + days + ' 天，依公版「7 天內急件，其餘普通件」註記建議為' + value + '。' };
  }
  function evaluate(data) {
    data = data || {};
    var messages = [];
    function add(code, level, field, message, documents) { messages.push({ code: code, level: level, field: field, message: message, documents: documents.slice() }); }
    [
      ['meetingName', ['meetingName', 'name'], '會議名稱', allDocuments],
      ['reference', ['reference', 'documentNo', 'meetingCode', 'referenceNo'], '會議字號；請向程序主委取得', allDocuments],
      ['recorder', ['recorder', 'writer'], '會議紀錄人員', ['notice', 'establishment', 'resolutions', 'minutes']],
      ['location', ['location', 'meetingLocation'], '完整會議地點或線上會議地點', allDocuments],
      ['issueDate', ['issueDate', 'proposalDate'], '發文日期或可沿用的提案日期', ['notice']],
      ['proposalDate', ['proposalDate'], '提案日期', ['proposal']]
    ].forEach(function (entry) {
      if (!text(pick(data, entry[1]))) add('MISSING_' + entry[0].replace(/([A-Z])/g, '_$1').toUpperCase(), 'warning', entry[0], '尚未填寫' + entry[2] + '，可先保留草稿，送件前請補齊。', entry[3]);
    });
    if (text(pick(data, ['reference', 'documentNo', 'meetingCode', 'referenceNo'])) && !text(data.issueNumber)) add('MISSING_ISSUE_NUMBER', 'warning', 'issueNumber', '已有會議字號，尚未填寫完整發文字號；請依核發內容填寫，學年度不由開會日期推定。', ['notice']);
    if (data.procedureConfirmed === false && text(pick(data, ['meetingName', 'name'])) && text(pick(data, ['reference', 'documentNo', 'meetingCode', 'referenceNo']))) add('PROCEDURE_CONFIRMATION_PENDING', 'info', 'procedureConfirmed', '會議名稱與字號已填寫，尚待向程序主委確認是否正確；產生文件不等於完成申請或送件。', ['notice', 'signin', 'establishment']);
    if (data.nextMeetingConfirmed === false && text(data.nextCode)) add('NEXT_MEETING_CODE_UNCONFIRMED', 'warning', 'nextCode', '已填寫後次議案編碼；公版註記須待下次會議成會後手填，請先確認下次會議已成會及編碼正確。', ['proposal', 'resolutions']);
    var meeting = meetingDate(data), rawDate = pick(data, ['date', 'meetingDate']), rawTime = pick(data, ['time', 'meetingTime']);
    var canonical = data.dateTime || data.parsedDateTime;
    if (!text(rawDate) && !canonical) add('MISSING_MEETING_DATE', 'warning', 'date', '尚未填寫開會日期，可輸入西元或民國年。', allDocuments);
    else if (!meeting) add('INVALID_MEETING_DATE', 'error', 'date', '開會日期無法辨識或不存在，請檢查西元／民國年設定與日期。', allDocuments);
    if (!text(rawTime) && !(canonical && canonical.valid !== false && (canonical.time24 || canonical.isoLocal || Number.isInteger(canonical.hour)))) add('MISSING_MEETING_TIME', 'warning', 'time', '尚未填寫開會時間；可用 12 或 24 小時制輸入，公版以 24 小時制輸出。', allDocuments);
    else if (text(rawDate) && text(rawTime) && core && typeof core.parseMeetingDateTime === 'function') {
      var dateTime = core.parseMeetingDateTime(rawDate, rawTime, data.calendar || 'auto');
      if (meeting && !dateTime.valid) add('INVALID_MEETING_TIME', 'error', 'time', '開會時間無法辨識，請檢查上午／下午與時分。', allDocuments);
    }
    ['issueDate', 'proposalDate'].forEach(function (field) {
      if (text(data[field]) && !parseDate(data[field], 'auto')) add('INVALID_' + field.replace(/([A-Z])/g, '_$1').toUpperCase(), 'error', field, (field === 'issueDate' ? '發文' : '提案') + '日期無法辨識或不存在。', field === 'issueDate' ? ['notice'] : ['proposal']);
    });
    var issued = issueDate(data);
    if (meeting && issued && issued.ordinal > meeting.ordinal) add('ISSUE_AFTER_MEETING', 'error', text(data.issueDate) ? 'issueDate' : 'proposalDate', '發文／提案日期晚於開會日，請核對日期；暫不建議速別。', ['notice', 'proposal']);
    var proposal = parseDate(data.proposalDate, 'auto'), issue = parseDate(data.issueDate, 'auto');
    if (text(data.proposalDate) && !text(data.proposalDateTimeLabel) && !text(data.proposalTime)) add('MISSING_PROPOSAL_TIME', 'warning', 'proposalTime', '提案單須填寫提案日期與時間；目前尚未填寫提案時間，送件前請補齊。', ['proposal']);
    if (proposal && text(data.proposalTime) && core && typeof core.parseMeetingDateTime === 'function' && !core.parseMeetingDateTime(data.proposalDate, data.proposalTime, 'auto').valid) add('INVALID_PROPOSAL_TIME', 'error', 'proposalTime', '提案時間無法辨識，請檢查上午／下午與時分；公版以 24 小時制輸出。', ['proposal']);
    if (proposal && issue && proposal.ordinal !== issue.ordinal) add('ISSUE_PROPOSAL_DATE_MISMATCH', 'warning', 'issueDate', '公版註記「發文日期參照提案日期」；目前兩者日期不同，送件前請確認。', ['notice', 'proposal']);
    var priority = suggestPriority(data);
    if (priority && text(data.priority) && text(data.priority) !== priority.value) add('PRIORITY_MISMATCH', 'warning', 'priority', priority.reason + ' 目前選擇為「' + text(data.priority) + '」，請確認。', ['notice']);

    var cosigners = uniqueNames(data.coSigners);
    if (cosigners.length < 3) add('COSIGNERS_BELOW_THREE', 'warning', 'coSigners', '公版註記需至少三位連署人；目前填寫 ' + cosigners.length + ' 位不重複人員。可先保留草稿，連署簽章仍須確認。', ['establishment', 'proposal']);

    var countFields = [
      { key: 'expectedCount', keys: ['expectedCount'], label: '應到' },
      { key: 'attendanceCount', keys: ['attendanceCount', 'actualCount'], label: '實到' },
      { key: 'absentCount', keys: ['absentCount'], label: '缺席' }
    ];
    var counts = {}, missingCounts = [];
    countFields.forEach(function (entry) {
      var value = text(pick(data, entry.keys));
      if (!value) { missingCounts.push(entry.label); return; }
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) add('INVALID_' + entry.key.replace(/([A-Z])/g, '_$1').toUpperCase(), 'error', entry.key, entry.label + '人數應為 0 或正整數，請依簽到結果核對。', ['resolutions', 'minutes']);
      else counts[entry.key] = Number(value);
    });
    if (missingCounts.length) add('ATTENDANCE_COUNTS_UNCONFIRMED', 'info', 'expectedCount', missingCounts.join('、') + '人數尚待確認；受邀名冊不會自動轉成實到人數。', ['resolutions', 'minutes']);
    if (counts.expectedCount !== undefined && counts.attendanceCount !== undefined && counts.attendanceCount > counts.expectedCount) add('ACTUAL_EXCEEDS_EXPECTED', 'error', 'attendanceCount', '實到人數大於應到人數，請核對應到範圍及簽到表。', ['resolutions', 'minutes']);
    if (Object.keys(counts).length === 3 && counts.attendanceCount + counts.absentCount !== counts.expectedCount) add('ATTENDANCE_SUM_MISMATCH', 'warning', 'absentCount', '實到加缺席人數不等於應到人數，請依實際簽到結果核對。', ['minutes']);
    var invited = names(data.attendees).length || (Array.isArray(data.participants) && data.participants.some(function (person) { return person && text(person.name) && (!person.category || person.category === 'present'); }));
    if (invited && !names(data.actualAttendees).length) add('ACTUAL_ATTENDEES_UNCONFIRMED', 'info', 'actualAttendees', '目前只有受邀出席名冊，會議紀錄的實際出席者仍待簽到表或人工確認。', ['minutes']);

    (Array.isArray(data.resolutions) ? data.resolutions : []).forEach(function (resolution, index) {
      if (!resolution || typeof resolution !== 'object') return;
      var prefix = '第 ' + (index + 1) + ' 項決議：', votes = {}, supplied = {};
      [['voteFor', '同意', 'FOR'], ['voteAgainst', '不同意', 'AGAINST']].forEach(function (entry) {
        var value = text(resolution[entry[0]]);
        supplied[entry[0]] = !!value;
        if (!value) return;
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) add('INVALID_RESOLUTION_VOTE_' + entry[2], 'error', 'resolutionList', prefix + entry[1] + '人數應為 0 或正整數，請依會議紀錄核對。', ['resolutions', 'minutes']);
        else votes[entry[0]] = Number(value);
      });
      if (supplied.voteFor !== supplied.voteAgainst) add('RESOLUTION_VOTE_PAIR_INCOMPLETE', 'warning', 'resolutionList', prefix + '僅填寫' + (supplied.voteFor ? '同意' : '不同意') + '人數，請補齊另一欄或確認本案的表決記錄方式。', ['resolutions', 'minutes']);
      if (supplied.voteFor && supplied.voteAgainst && (!text(resolution.outcome) || resolution.outcome === 'pending')) add('RESOLUTION_OUTCOME_UNCONFIRMED', 'warning', 'resolutionList', prefix + '已填寫同意及不同意人數，尚未確認通過、修正後通過、不予通過或撤案；產生器不依票數推定表決結果。', ['resolutions', 'minutes']);
      if (resolution.outcome === 'amended' && !text(resolution.amendment)) add('RESOLUTION_AMENDMENT_MISSING', 'warning', 'resolutionList', prefix + '已選擇修正後通過，請填寫修正內容。', ['resolutions', 'minutes']);
      var recordedVotes = Object.keys(votes).reduce(function (sum, key) { return sum + votes[key]; }, 0);
      if (counts.attendanceCount !== undefined && recordedVotes > counts.attendanceCount) add('RESOLUTION_VOTES_EXCEED_ATTENDANCE', 'warning', 'resolutionList', prefix + '已填票數合計 ' + recordedVotes + ' 人，超過目前實到 ' + counts.attendanceCount + ' 人，請核對表決範圍與簽到資料；此提示不判定決議是否通過。', ['resolutions', 'minutes']);
    });

    var stamps = (Array.isArray(data.stamps) ? data.stamps : []).filter(function (stamp) { return stamp && stamp.active !== false && stamp.enabled !== false && text(stamp.dataUrl) && (!Array.isArray(stamp.documents) || stamp.documents.length); });
    if (data.signatureMethod === 'handwritten' && stamps.length) add('MIXED_SIGNATURE_METHOD', 'warning', 'signatureMethod', '目前選擇統一手寫簽章，但仍有電子印章套用至文件。公版要求簽章方式統一，請確認使用方式。', ['establishment', 'proposal', 'resolutions', 'minutes']);
    if (data.signatureMethod === 'stamp') {
      if (!stamps.length) add('STAMPS_NOT_PLACED', 'warning', 'stamps', '目前選擇統一蓋章，尚未放置電子印章；可先匯出草稿或列印後依流程蓋章。', ['establishment', 'proposal', 'resolutions', 'minutes']);
      Object.keys(signatureRoles).forEach(function (document) {
        var roles = signatureRoles[document];
        var hasCosigners = document === 'establishment' || document === 'proposal';
        var applicable = stamps.filter(function (stamp) { return (roles.includes(stamp.role) || (hasCosigners && /^cosigner[123]$/.test(stamp.role))) && (!Array.isArray(stamp.documents) || stamp.documents.includes(document)); });
        if (!applicable.length) return;
        var missing = roles.filter(function (role) { return !applicable.some(function (stamp) { return stamp.role === role; }); });
        if (missing.length) add('INCOMPLETE_STAMPS_' + document.toUpperCase(), 'warning', 'stamps', documentLabels[document] + '已放置部分電子印章，尚缺' + missing.map(function (role) { return roleLabels[role]; }).join('、') + '；請確認蓋章方式一致並補上簽章日期。', [document]);
        if (hasCosigners && cosigners.length >= 3) {
          var unsigned = ['cosigner1', 'cosigner2', 'cosigner3'].filter(function (role) { return !applicable.some(function (stamp) { return stamp.role === role; }); });
          if (unsigned.length) add('INCOMPLETE_COSIGNER_STAMPS_' + document.toUpperCase(), 'warning', 'stamps', documentLabels[document] + '已使用電子印章，連署人' + unsigned.map(function (role) { return cosigners[Number(role.slice(-1)) - 1]; }).join('、') + '尚未放置對應簽章圖片；填入姓名不能代替連署簽章，可先匯出草稿後核對。', [document]);
        }
      });
    }
    return messages;
  }

  return { version: 1, source: '使用者提供的會議六寶公版', sources: sources, guidance: guidance, evaluate: evaluate, suggestPriority: suggestPriority };
});
