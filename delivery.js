(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.MeetingDelivery = factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const DOCUMENT_LABELS = Object.freeze(['會議通知', '會議簽到', '成會單', '提案單', '決議單', '會議記錄']);
  const MIME_LIMIT = 18 * 1024 * 1024, FILE_LIMIT = 10 * 1024 * 1024, TOTAL_LIMIT = 25 * 1024 * 1024;
  const FIXED_DATE = new Date('2020-01-01T00:00:00Z');
  const clean = value => value == null ? '' : String(value).trim();
  const safeName = value => clean(value).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '_').slice(0, 160) || '未命名檔案';

  function normalizeEmail(value) {
    const email = clean(value);
    if (!email || email.length > 254 || /[\s\r\n<>,;，；]/.test(email)) return '';
    const parts = email.split('@');
    if (parts.length !== 2 || !parts[0] || parts[0].length > 64 || parts[0].startsWith('.') || parts[0].endsWith('.') || parts[0].includes('..')) return '';
    if (!/^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+$/.test(parts[0])) return '';
    const domain = parts[1].toLowerCase();
    if (domain.length > 253 || !domain.includes('.') || !domain.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return '';
    return parts[0].toLowerCase() + '@' + domain;
  }
  function parseAddressList(value) {
    if (Array.isArray(value)) return value.flatMap(parseAddressList);
    return clean(value).split(/[\n,，;；]+/).map(clean).filter(Boolean);
  }
  function collectRecipients(participants, extras) {
    const result = { to: [], cc: [], bcc: [], invalid: [], missing: [], duplicates: [] }, pending = { to: [], cc: [], bcc: [] };
    for (const person of Array.isArray(participants) ? participants : []) {
      if (!person || typeof person !== 'object' || person.deliveryEnabled === false) continue;
      const kind = 'cc', name = clean(person.name), raw = clean(person.email);
      if (!raw) { result.missing.push({ name, category: person.category || 'present' }); continue; }
      pending[kind].push({ value: raw, name });
    }
    for (const kind of ['to', 'cc', 'bcc']) for (const value of parseAddressList(extras && extras[kind])) pending[kind].push({ value, name: '' });
    const seen = new Map();
    for (const kind of ['to', 'cc', 'bcc']) for (const item of pending[kind]) {
      const email = normalizeEmail(item.value);
      if (!email) { result.invalid.push({ ...item, kind }); continue; }
      if (seen.has(email)) { result.duplicates.push({ email, kept: seen.get(email), ignored: kind }); continue; }
      seen.set(email, kind); result[kind].push(email);
    }
    return result;
  }
  function selectAttachments(attachments, ids) {
    const all = Array.isArray(attachments) ? attachments : [];
    if (all.length > 100) throw new Error('會議資料最多 100 份。');
    const wanted = ids == null ? null : new Set(Array.from(ids, String));
    if (wanted) for (const id of wanted) if (!all.some(item => item && String(item.id) === id)) throw new Error('選取的會議附件已不存在，請重新確認。');
    const chosen = all.filter(item => item && (wanted ? wanted.has(String(item.id)) : item.include !== false));
    const names = new Set(), result = []; let total = 0;
    for (const item of chosen) {
      if (!root.Blob || !(item.blob instanceof root.Blob)) throw new Error('附件「' + clean(item.name) + '」原檔遺失，請重新加入後再準備。');
      const size = Number(item.size);
      if (!Number.isSafeInteger(size) || size < 0 || size !== item.blob.size) throw new Error('附件「' + clean(item.name) + '」大小與原檔不符，請重新加入。');
      if (size > FILE_LIMIT) throw new Error('附件「' + clean(item.name) + '」超過 10 MB。');
      total += size; if (total > TOTAL_LIMIT) throw new Error('會議附件合計超過 25 MB。');
      const name = typeof item.name === 'string' ? item.name : '';
      if (!name.trim() || name.length > 500 || /[\/\\\u0000-\u001f\u007f]/.test(name) || name === '.' || name === '..') throw new Error('附件原檔名無法安全使用，請先在電腦重新命名再加入：' + name);
      const base = name.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_'), collision = names.has(base.toLowerCase()); names.add(base.toLowerCase());
      const archivePath = '會議資料/' + (collision ? '附件-' + (result.length + 1) + '/' : '') + base;
      const rawType = clean(item.type || item.blob.type), type = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(rawType) ? rawType : 'application/octet-stream';
      result.push({ id: clean(item.id), name, archivePath, originalName: name, purpose: clean(item.purpose) || '附件', type, size, blob: item.blob });
    }
    return result;
  }
  function assessSize(bytes, limit, partCount) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('檔案大小無效。');
    const supplied = Number(limit), encodedLimitBytes = Number.isFinite(supplied) && supplied > 0 ? Math.min(MIME_LIMIT, Math.floor(supplied)) : MIME_LIMIT;
    const encoded = Math.ceil(bytes / 3) * 4;
    const estimatedMimeBytes = encoded + Math.ceil(encoded / 76) * 2 + 8192 + Math.max(0, Number(partCount) || 0) * 2048;
    return { sourceBytes: bytes, estimatedMimeBytes, encodedLimitBytes, needsCloudLink: estimatedMimeBytes > encodedLimitBytes };
  }
  function formatPreview(data, recipients, materials, options) {
    data = data || {}; options = options || {};
    const meetingName = clean(data.meetingName) || '未命名會議';
    const subject = clean(options.subject || '【會議資料】' + meetingName).replace(/[\u0000-\u001f\u007f]+/g, ' ');
    const custom = clean(options.bodyText);
    const bodyText = custom || [
      '各位與會人員您好：', '',
      '檢附「' + meetingName + '」會議六寶及本次會議資料，請查收。',
      clean(data.dateTimeLabel || [data.date, data.time].map(clean).filter(Boolean).join(' ')) ? '會議時間：' + clean(data.dateTimeLabel || [data.date, data.time].map(clean).filter(Boolean).join(' ')) : '',
      clean(data.location) ? '會議地點：' + clean(data.location) : '',
      '', '會議六寶：' + DOCUMENT_LABELS.join('、'),
      '會議資料：' + ((materials || []).length ? materials.map(item => item.name).join('、') : '本次未選擇其他附件'),
      '', clean(data.convener) ? clean(data.convener) + ' 敬上' : '會議承辦人 敬上'
    ].filter(line => line !== null).join('\n').replace(/\n{3,}/g, '\n\n');
    return { requestedAccount: clean(options.requestedAccount || 'ntut_sc@mail.ntut.edu.tw'), subject, bodyText, to: [...recipients.to], cc: [...recipients.cc], bcc: [...recipients.bcc] };
  }
  function completionState(previous, options) {
    options = options || {};
    if (!options.completed) return { status: 'draft', fingerprint: '', automaticDispatch: false };
    const same = previous && previous.fingerprint && previous.fingerprint === options.fingerprint;
    return { status: options.connected === true ? 'prepared' : 'not_connected', fingerprint: clean(options.fingerprint), duplicate: !!same, automaticDispatch: false };
  }
  function createPlan(data, options) {
    data = data || {}; options = options || {};
    const recipients = collectRecipients(data.participants, options), errors = [], warnings = [];
    if (!clean(data.meetingName)) errors.push('請填寫會議名稱。');
    if (!recipients.to.length && !recipients.cc.length && !recipients.bcc.length) errors.push('請填寫至少一個有效的收件人電子郵件。');
    if (recipients.invalid.length) errors.push('有 ' + recipients.invalid.length + ' 個電子郵件格式無效。');
    if (recipients.missing.length) errors.push('有 ' + recipients.missing.length + ' 位與會人員尚未填寫電子郵件。');
    if (recipients.duplicates.length) warnings.push('已合併 ' + recipients.duplicates.length + ' 個重複收件地址。');
    let materials = [];
    try { materials = selectAttachments(data.attachments, options.attachmentIds); } catch (error) { errors.push(error.message); }
    const size = assessSize(materials.reduce((sum, item) => sum + item.size, 0), options.mimeLimitBytes, materials.length + 6);
    if (size.needsCloudLink) warnings.push('預估郵件附件過大，需完成雲端歸檔後改寄受權限保護的連結。');
    const completion = completionState(options.previous, { completed: options.completed, connected: options.connected, fingerprint: options.fingerprint });
    return { schema: 'meeting-delivery-plan', version: 1, ...completion, recipients, preview: formatPreview(data, recipients, materials, options), materials, size, errors, warnings, canPrepare: errors.length === 0, canSend: false };
  }
  function stableStringify(value) {
    if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
    return JSON.stringify(value);
  }
  async function fingerprint(value) {
    if (!root.crypto || !root.crypto.subtle) throw new Error('此瀏覽器無法建立安全的檔案識別碼，請使用新版瀏覽器。');
    let bytes;
    if (root.Blob && value instanceof root.Blob) bytes = await value.arrayBuffer();
    else if (value instanceof Uint8Array || value instanceof ArrayBuffer) bytes = value;
    else bytes = new TextEncoder().encode(stableStringify(value));
    return Array.from(new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes)), item => item.toString(16).padStart(2, '0')).join('');
  }
  async function buildPackage(data, options) {
    options = options || {};
    // Keep one completion action tied to one snapshot even while the user edits.
    if (typeof root.structuredClone === 'function') data = root.structuredClone(data);
    else data = { ...data, ...Object.fromEntries(['participants', 'resolutions', 'stamps', 'agendaNotes', 'attachments'].map(key => [key, Array.isArray(data && data[key]) ? data[key].map(item => ({ ...item })) : []])) };
    const plan = createPlan(data, options);
    if (!plan.canPrepare) throw new Error(plan.errors.join('\n'));
    const engine = options.docxGenerator || root.MeetingNativeDocx, Zip = options.JSZip || root.JSZip;
    if (!engine || typeof engine.generate !== 'function' || !Zip) throw new Error('Word 或壓縮工具尚未就緒，請重新整理後再試。');
    const docxPackage = await engine.generate('all', data), source = await Zip.loadAsync(await docxPackage.arrayBuffer());
    const entries = Object.values(source.files).filter(item => !item.dir);
    if (entries.length !== 6 || !DOCUMENT_LABELS.every(label => entries.filter(item => item.name.endsWith('_' + label + '.docx')).length === 1)) throw new Error('六寶 Word 未完整產生，請重新準備。');
    const archive = new Zip(), files = [], documents = [], materials = [];
    for (const label of DOCUMENT_LABELS) {
      const entry = entries.find(item => item.name.endsWith('_' + label + '.docx')), bytes = await entry.async('uint8array'), name = safeName(entry.name);
      const item = { name, path: '六寶/' + name, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: bytes.byteLength, sha256: await fingerprint(bytes) };
      archive.file(item.path, bytes, { date: FIXED_DATE, createFolders: false }); documents.push(item); files.push({ ...item, blob: new root.Blob([bytes], { type: item.type }) });
    }
    for (const material of plan.materials) {
      const bytes = new Uint8Array(await material.blob.arrayBuffer());
      const item = { name: material.name, originalName: material.originalName, path: material.archivePath, purpose: material.purpose, type: material.type, size: bytes.byteLength, sha256: await fingerprint(bytes) };
      archive.file(item.path, bytes, { date: FIXED_DATE, createFolders: false }); materials.push(item); files.push({ ...item, blob: material.blob });
    }
    const size = assessSize(files.reduce((sum, item) => sum + item.size, 0), options.mimeLimitBytes, files.length);
    const manifest = { schema: 'meeting-delivery-package', version: 1, meetingName: clean(data.meetingName), reference: clean(data.reference), documents, materials, delivery: { status: 'prepared', requestedAccount: plan.preview.requestedAccount, subject: plan.preview.subject, recipientCount: plan.recipients.to.length + plan.recipients.cc.length + plan.recipients.bcc.length, needsCloudLink: size.needsCloudLink }, notice: '本檔案僅為歸檔與寄送準備。尚未上傳雲端硬碟或寄出郵件；未包含專案備份或獨立印章圖片。' };
    archive.file('歸檔清單.json', JSON.stringify(manifest, null, 2), { date: FIXED_DATE, createFolders: false });
    const blob = new root.Blob([await archive.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })], { type: 'application/zip' });
    const name = safeName(data.meetingName).slice(0, 90) + '_六寶及會議資料.zip';
    const idempotencyKey = await fingerprint({ meetingName: manifest.meetingName, reference: manifest.reference, requestedAccount: plan.preview.requestedAccount, recipients: { to: plan.recipients.to, cc: plan.recipients.cc, bcc: plan.recipients.bcc }, subject: plan.preview.subject, bodyText: plan.preview.bodyText, documents, materials });
    const dispatchPayload = { schema: 'meeting-dispatch-request', version: 1, idempotencyKey, meetingName: manifest.meetingName, reference: manifest.reference, requestedAccount: plan.preview.requestedAccount, recipients: { to: [...plan.recipients.to], cc: [...plan.recipients.cc], bcc: [...plan.recipients.bcc] }, subject: plan.preview.subject, bodyText: plan.preview.bodyText, documents, materials, size, archiveName: name, archiveSha256: await fingerprint(blob), status: 'prepared' };
    return { blob, filename: name, manifest, files, plan: { ...plan, size, canSend: false, ...completionState(options.previous, { completed: options.completed, connected: options.connected, fingerprint: idempotencyKey }) }, fingerprint: idempotencyKey, dispatchPayload };
  }

  return Object.freeze({ DOCUMENT_LABELS, MIME_LIMIT, normalizeEmail, parseAddressList, collectRecipients, selectAttachments, assessSize, formatPreview, completionState, createPlan, fingerprint, buildPackage });
});
