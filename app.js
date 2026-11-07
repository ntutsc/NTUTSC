(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fields = [...document.querySelectorAll('[data-field]')].map(node => node.id);
  function newRegistryId() { return globalThis.crypto?.randomUUID?.() || 'meeting-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2); }
  const blank = () => ({ schema: 'meeting-studio', version: 1, registryId:newRegistryId(), ...Object.fromEntries(fields.map(key => [key, key === 'calendar' ? 'auto' : ''])), sharedLinks: defaultSharedLinks(), cloudSources: blankCloudSources(), personnelDirectory: MeetingPersonnel.normalizeDirectory(window.MeetingPersonnelDirectory || []), personnelSelection: [], participants: [], copyPeople: [], attachments: [], resolutions: [], stamps: [], agendaNotes: [], deliveryContacts: [], cloudDispatch: null, dispatchHistory: [], autoOrganize: true, aiRecordDraft: null, meetingCompleted: false, minutesReviewed: false, procedureConfirmed: false, nextMeetingConfirmed: false });
  let state = blank(), db = null, saveTimer, syncTimer, saveSequence = 0, toastTimer;
  let view = 'details', documentType = 'notice', mediaFile = null, mediaURL = null, speechController = null;
  let ready = false, loadingExcel = null, persistenceMode = 'memory';
  let stampEditor = null, personnelPicker = null, formControls = null;
  const cloudRequests = { personnel: null, numbers: null };
  let cloudTimer = null;
  let aiDraft = null;
  let recordJob = null;
  let deliveryConnection = { configured: false, signedIn: false, connected: false, canSend: false, message: '尚未查詢 Google 連線。' }, connectionRequest = null, dispatchJob = null, dispatchLookup = null, lastConnectionCheck = 0;
  let googleDiagnostics = null, diagnosticsRequest = null;
  const verifiedDispatchKeys = new Set();
  const CLOUD_INTERVAL = 5 * 60 * 1000;
  const MAX_ATTACHMENT = 10 * 1024 * 1024, MAX_TOTAL = 25 * 1024 * 1024;
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  const uid = () => globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  const sizeText = bytes => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
  const filename = suffix => (state.meetingName || '未命名會議').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 90) + '_' + suffix;

  function toast(message, error) {
    clearTimeout(toastTimer); $('toast').textContent = message; $('toast').classList.toggle('error', !!error); $('toast').hidden = false;
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, error ? 8000 : 4200);
  }
  function storageStatus(message, warning) { $('storageStatus').textContent = message; $('storageStatus').classList.toggle('warning', !!warning); }
  function defaultSharedLinks() { return [{ id: 'regulations-folder', label: '現行法規資料夾', url: 'https://drive.google.com/drive/folders/1UjRxqWKm89T77YL52RSvGHfjN4TlzKyo' }]; }
  function sharedURL(value) {
    const text = String(value || '').trim();
    if (!text || text.length > 2000 || /[\u0000-\u0020\u007f]/.test(text)) throw new Error('請貼上 2,000 字內、無空白的 HTTPS 共用網址。');
    let url; try { url = new URL(text); } catch (_) { throw new Error('共用網址格式有誤。'); }
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('共用網址須使用 HTTPS，且不可包含帳號或密碼。');
    return url.href;
  }
  function sanitizeSharedLinks(input) {
    if (!Array.isArray(input)) return defaultSharedLinks();
    if (input.length > 30) throw new Error('共用網址最多 30 筆。');
    return input.map((item, index) => {
      if (!item || typeof item.label !== 'string' || !item.label.trim() || item.label.length > 100) throw new Error('共用網址名稱請填 1 至 100 字。');
      return { id: 'shared-' + index, label: item.label.trim(), url: sharedURL(item.url) };
    });
  }
  function blankCloudSources() {
    const source = () => ({ url: '', loadedUrl: '', auto: false, lastUpdated: '', lastChecked: '', lastError: '', count: 0 });
    return { personnel: source(), numbers: { ...source(), entries: [] } };
  }
  function sanitizeCloudSources(input) {
    const result = blankCloudSources();
    for (const kind of ['personnel', 'numbers']) {
      const raw = input && input[kind]; if (!raw || typeof raw !== 'object') continue;
      const target = result[kind];
      if (typeof raw.url === 'string' && raw.url.trim()) {
        MeetingCloudSources.normalizeURL(raw.url);
        target.url = raw.url.trim(); target.auto = raw.auto === true;
      }
      if (typeof raw.loadedUrl === 'string' && raw.loadedUrl.trim()) { MeetingCloudSources.normalizeURL(raw.loadedUrl); target.loadedUrl = raw.loadedUrl.trim(); }
      for (const key of ['lastUpdated', 'lastChecked']) if (typeof raw[key] === 'string' && Number.isFinite(Date.parse(raw[key]))) target[key] = raw[key];
      target.lastError = typeof raw.lastError === 'string' ? raw.lastError.slice(0, 500) : '';
      target.count = Number.isInteger(raw.count) && raw.count >= 0 && raw.count <= 2000 ? raw.count : 0;
      if (kind === 'numbers' && Array.isArray(raw.entries)) {
        const seen = new Set();
        target.entries = raw.entries.slice(0, 2000).filter(item => item && typeof item.reference === 'string' && item.reference.trim()).map(item => Object.fromEntries(['reference', 'meetingName', 'issueNumber', 'status', 'date'].map(key => [key, String(item[key] || '').trim().slice(0, 500)]))).filter(item => { if (seen.has(item.reference)) return false; seen.add(item.reference); return true; });
      }
    }
    return result;
  }
  function snapshot(withBlobs) {
    return { ...state, updatedAt: new Date().toISOString(), aiRecordDraft: sanitizeRecordDraft(state.aiRecordDraft), cloudDispatch: sanitizeDispatchReceipt(state.cloudDispatch), dispatchHistory: sanitizeDispatchHistory(state.dispatchHistory), sharedLinks: sanitizeSharedLinks(state.sharedLinks), cloudSources: sanitizeCloudSources(state.cloudSources), personnelDirectory: MeetingPersonnel.normalizeDirectory(state.personnelDirectory), personnelSelection: state.personnelSelection.map(item => ({...item})), stamps: MeetingStamps.sanitize(state.stamps), deliveryContacts: state.deliveryContacts.map(item => ({...item})), agendaNotes: state.agendaNotes.map(item => ({ ...item })), participants: state.participants.map(item => ({ ...item })), resolutions: state.resolutions.map(item => ({ ...item })), attachments: state.attachments.map(({ blob, ...item }) => withBlobs ? { ...item, blob } : item) };
  }
  async function openStorage() {
    try {
      db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('meeting-studio-local-v1', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('drafts');
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('本機儲存被其他分頁占用'));
      });
      const saved = await new Promise((resolve, reject) => { const tx = db.transaction('drafts', 'readonly'); const r = tx.objectStore('drafts').get('current'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      persistenceMode = 'indexeddb';
      if (saved) state = sanitize(saved, true);
      else {
        try { const fallback = localStorage.getItem('meeting-studio-fallback'); if (fallback) state = sanitize(JSON.parse(fallback), true); } catch (_) { /* empty fallback */ }
      }
      storageStatus('草稿會自動儲存於此瀏覽器');
    } catch (_) {
      db = null;
      try { const saved = localStorage.getItem('meeting-studio-fallback'); if (saved) state = sanitize(JSON.parse(saved), true); persistenceMode = 'localstorage'; }
      catch (_) { persistenceMode = 'memory'; }
      storageStatus('完整儲存不可用，請備份專案', true);
    }
  }
  function saveSoon() {
    if (!ready) return;
    clearTimeout(saveTimer); storageStatus('正在儲存草稿…'); saveTimer = setTimeout(persist, 450);
  }
  async function persist() {
    clearTimeout(saveTimer); const sequence = ++saveSequence;
    try {
      if (db) {
        const saved = snapshot(true);
        await new Promise((resolve, reject) => { const tx = db.transaction('drafts', 'readwrite'); tx.objectStore('drafts').put(saved, 'current'); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
        if (sequence === saveSequence) storageStatus('已儲存於此瀏覽器');
      } else if (persistenceMode === 'localstorage') {
        localStorage.setItem('meeting-studio-fallback', JSON.stringify(snapshot(false)));
        storageStatus(state.attachments.length ? '表單已儲存；附件請備份專案' : '表單已儲存於此瀏覽器', !!state.attachments.length);
      } else storageStatus('此瀏覽器無法儲存，請備份專案', true);
    } catch (_) { storageStatus('儲存失敗或空間不足，請備份專案', true); }
  }
  function sanitize(input, allowBlobs) {
    if (!input || input.schema !== 'meeting-studio' || input.version !== 1) throw new Error('這不是支援的會議專案檔（版本 1）。');
    const result = blank();
    result.registryId = typeof input.registryId === 'string' && /^[A-Za-z0-9._:-]{8,150}$/.test(input.registryId) ? input.registryId : newRegistryId();
    result.referenceAgendas = (Array.isArray(input.referenceAgendas)?input.referenceAgendas:[]).filter(item=>item&&typeof item.name==='string'&&typeof item.text==='string').map(item=>({id:String(item.id||uid()),name:item.name.slice(0,300),text:item.text}));
    for (const key of fields) result[key] = typeof input[key] === 'string' ? input[key] : result[key];
    if (!['auto', 'roc', 'gregorian'].includes(result.calendar)) result.calendar = 'auto';
    result.minutesReviewed = input.minutesReviewed === true;
    result.autoOrganize = input.autoOrganize !== false;
    result.aiRecordDraft = sanitizeRecordDraft(input.aiRecordDraft);
    result.meetingCompleted = input.meetingCompleted === true;
    result.cloudDispatch = sanitizeDispatchReceipt(input.cloudDispatch);
    result.dispatchHistory = sanitizeDispatchHistory(input.dispatchHistory);
    result.cloudSources = sanitizeCloudSources(input.cloudSources);
    result.sharedLinks = sanitizeSharedLinks(input.sharedLinks);
    result.personnelDirectory = result.cloudSources.personnel.lastUpdated ? MeetingPersonnel.normalizeDirectory(input.personnelDirectory || []) : MeetingPersonnel.mergeDirectory(window.MeetingPersonnelDirectory || [], input.personnelDirectory || []);
    result.personnelSelection = (Array.isArray(input.personnelSelection) ? input.personnelSelection : []).filter(item => item && typeof item.directoryId === 'string').map(item => ({directoryId:item.directoryId,customCategory:String(item.customCategory||'').slice(0,100),category:['present','observer','copy','present_copy','custom'].includes(item.category)?item.category:'present'}));
    if(result.personnelSelection.length>2000) throw new Error('已勾選人員超過2,000人。');
    result.deliveryContacts = (Array.isArray(input.deliveryContacts) ? input.deliveryContacts : []).slice(0,2000).filter(item => item && typeof item.name === 'string').map(item => ({name:item.name.slice(0,300),unit:String(item.unit||'').slice(0,300),category:['present','observer','copy','present_copy','custom'].includes(item.category)?item.category:'present',email:String(item.email||'').slice(0,320).replace(/[\r\n]/g,''),directoryId:typeof item.directoryId==='string'?item.directoryId:''}));
    result.procedureConfirmed = input.procedureConfirmed === true; result.nextMeetingConfirmed = input.nextMeetingConfirmed === true;
    result.agendaNotes = (Array.isArray(input.agendaNotes) ? input.agendaNotes : []).filter(item => item && typeof item.title === 'string' && typeof item.body === 'string').map(item => ({ id: uid(), title: item.title, body: item.body }));
    result.stamps = MeetingStamps.sanitize(input.stamps || []);
    result.participants = (Array.isArray(input.participants) ? input.participants : []).slice(0, 2000).filter(item => item && typeof item.name === 'string' && item.name.trim()).map(item => ({ name: item.name.slice(0, 300), role: String(item.role || '').slice(0, 300), unit: String(item.unit || '').slice(0, 300), className: String(item.className || '').slice(0, 100), studentId: String(item.studentId || '').slice(0, 100), email: String(item.email || '').slice(0, 320).replace(/[\r\n]/g, ''), ...(typeof item.directoryId === 'string' && item.directorySource === 'personnel' ? {directoryId:item.directoryId,directorySource:'personnel'} : {}), customCategory:String(item.customCategory||'').slice(0,100), category: ['present', 'observer', 'copy', 'present_copy', 'custom'].includes(item.category) ? item.category : 'present' }));
    for (const person of result.participants) {
      if (person.directorySource !== 'personnel') continue;
      const entry = result.personnelDirectory.find(item => item.id === person.directoryId);
      if (entry) for (const key of ['className', 'studentId']) if (!person[key]) person[key] = entry[key];
    }
    result.resolutions = (Array.isArray(input.resolutions) ? input.resolutions : []).slice(0, 1000).filter(item => item && typeof item.text === 'string').map(item => ({ id: uid(), text: item.text, previousMeetingReference: String(item.previousMeetingReference || '').slice(0, 300), owner: String(item.owner || '').slice(0, 300), dueDate: String(item.dueDate || '').slice(0, 100), voteFor: String(item.voteFor ?? ''), voteAgainst: String(item.voteAgainst ?? ''), outcome: ['pending', 'adopted', 'amended', 'rejected', 'withdrawn'].includes(item.outcome) ? item.outcome : 'pending', amendment: String(item.amendment || ''), status: ['pending', 'confirmed', 'in-progress', 'completed', 'cancelled'].includes(item.status) ? item.status : 'pending', sourceLine: Number.isInteger(item.sourceLine) && item.sourceLine > 0 ? item.sourceLine : '', sourceText: String(item.sourceText || ''), sourceKind: item.sourceKind === 'transcript' ? 'transcript' : 'minutes', origin: item.origin === 'manual' ? 'manual' : 'auto' }));
    let total = 0;
    result.attachments = (Array.isArray(input.attachments) ? input.attachments : []).slice(0, 100).filter(item => item && typeof item.name === 'string').map(item => {
      const size = Number(item.size); if (!Number.isFinite(size) || size < 0 || size > MAX_ATTACHMENT || (total += size) > MAX_TOTAL) throw new Error('附件大小超過專案限制。');
      if(item.name.length>500)throw Error('附件檔名超過可保留的長度，請確認檔案後重新匯入。');
      return { id: uid(), name: item.name, type: String(item.type || '').slice(0, 200), purpose: ['主旨', '說明', '討論資料', '附件'].includes(item.purpose) ? item.purpose : '附件', size, selectedForMail: item.selectedForMail !== false, blob: allowBlobs && item.blob instanceof Blob ? item.blob : null, base64: typeof item.base64 === 'string' ? item.base64 : undefined };
    });
    result.copyPeople=(Array.isArray(input.copyPeople)?input.copyPeople:[]).slice(0,2000).filter(p=>p&&typeof p.name==='string').map(p=>({name:p.name.slice(0,300),unit:String(p.unit||'').slice(0,300),role:String(p.role||'').slice(0,300),email:String(p.email||'').slice(0,320).replace(/[\r\n]/g,''),directoryId:typeof p.directoryId==='string'?p.directoryId:'',category:'copy'}));
    if(window.MeetingForm)MeetingForm.upgrade(result);
    return result;
  }
  function allParticipants() {
    const copyNames=String(state.copyRecipients||'').split(/[\r\n,，、;；]+/).map(s=>s.trim());
    const people = state.participants.concat((state.copyPeople||[]).filter(p=>copyNames.includes(p.name)&&!state.participants.some(a=>a.name===p.name))).map(person => ({ ...person,copy:copyNames.includes(person.name) }));
    const seen = new Set(people.map(person => person.category + '\0' + person.name));
    for (const [key, category] of [['attendees', 'present'], ['observers', 'observer'], ['copyRecipients', 'copy']]) {
      state[key].split(/[\r\n,，、;；]+/).map(name => name.trim()).filter(Boolean).forEach(name => {
        if(category==='copy'&&people.some(p=>p.name===name&&p.category!=='copy'))return;
        const identity = category + '\0' + name; if (!seen.has(identity)) { people.push({ name, role: '', unit: '', category }); seen.add(identity); }
      });
    }
    for (const person of people) {
      const contact = state.deliveryContacts.find(item => (person.directoryId && item.directoryId === person.directoryId) || (item.name === person.name && item.unit === (person.unit || '') && item.category === person.category));
      const matches=state.personnelDirectory.filter(entry=>(person.directoryId && entry.id===person.directoryId)||(person.studentId&&entry.studentId===person.studentId)||(entry.name===person.name&&(!person.unit||entry.unit===person.unit)));
      person.email=(contact&&contact.email)||person.email||(matches.length===1?matches[0].email:'')||'';
    }
    return people;
  }
  function documentData() {
    const parsed = MeetingCore.parseMeetingDateTime(state.date, state.time, state.calendar);
    const participants = allParticipants();
    const pad = value => String(value).padStart(2, '0');
    const dateLabel = answer => (answer.year > 1911 ? '中華民國 ' + (answer.year - 1911) : '西元 ' + answer.year) + ' 年 ' + pad(answer.month) + ' 月 ' + pad(answer.day) + ' 日';
    const weekday = new Date(0); if (parsed.valid) weekday.setUTCFullYear(parsed.year, parsed.month - 1, parsed.day);
    const dateTimeLabel = parsed.valid ? dateLabel(parsed) + ' 星期' + '日一二三四五六'[weekday.getUTCDay()] + ' ' + parsed.time24 : '';
    const normalizeDate = value => { if (!value.trim()) return ''; const answer = MeetingCore.parseMeetingDateTime(value, '00:00', 'auto'); return answer.valid ? dateLabel(answer) : value; };
    const proposal = MeetingCore.parseMeetingDateTime(state.proposalDate, state.proposalTime, 'auto');
    const proposalWeekday = new Date(0); if (proposal.valid) proposalWeekday.setUTCFullYear(proposal.year, proposal.month - 1, proposal.day);
    const proposalDateTimeLabel = proposal.valid ? dateLabel(proposal) + ' 星期' + '日一二三四五六'[proposalWeekday.getUTCDay()] + ' ' + proposal.time24 : '';
    let minutesBody = state.minutesText.trim();
    if (minutesBody.includes('會議紀錄（草稿）') && minutesBody.includes('狀態：待人工核對。決議摘錄保留原文；討論紀要與逐字稿均須由紀錄人確認。')) {
      const contentStart = minutesBody.indexOf('\n二、會議事由');
      if (contentStart >= 0) minutesBody = minutesBody.slice(contentStart).split(/\n附錄[：:]/)[0].trim();
    }
    minutesBody = MeetingCore.attachResolutionDetails(minutesBody, state.resolutions);
    const adjourn = state.adjournTime.trim() ? MeetingCore.parseMeetingDateTime('2000/01/01', state.adjournTime, 'gregorian') : null;
    return { ...state, minutesBody, adjournTime: adjourn?.valid ? adjourn.time24 : state.adjournTime, stamps: MeetingStamps.sanitize(state.stamps).filter(p=>!/^cosigner/.test(p.role)), headerTitle:window.MeetingForm?MeetingForm.headerTitle(state):state.headerTitle, issueNumber:window.MeetingForm?MeetingForm.issueNumber(state):state.issueNumber, recipient:state.recipient||'同出席者', dateTimeLabel, proposalDateTimeLabel, issueDate: normalizeDate(state.issueDate), proposalDate: normalizeDate(state.proposalDate), actualCount: state.attendanceCount, participants,
      attendees: participants.filter(person => ['present','present_copy','custom'].includes(person.category)).map(person => person.name).join('、'), observers: participants.filter(person => person.category === 'observer').map(person => person.name).join('、'), copyRecipients: participants.filter(person => person.copy||['copy','present_copy'].includes(person.category)).map(person => person.name).join('、'),
      dateDisplay: parsed.valid ? dateTimeLabel : [state.date, state.time].filter(Boolean).join(' '),
      minutesText: state.minutesText
    };
  }
  function renderSummary() {
    if(formControls)formControls.refresh();
    const parsed = MeetingCore.parseMeetingDateTime(state.date, state.time, state.calendar);
    $('summaryName').textContent = state.meetingName || '尚未命名的會議';
    $('summaryDate').textContent = parsed.valid ? parsed.displayRoc : '日期與時間待填寫或修正';
    $('summaryLocation').textContent = state.location || '地點待填寫';
    $('dateFeedback').textContent = state.date || state.time ? parsed.valid ? '✓ ' + parsed.displayRoc + ' ＝ 西元 ' + parsed.displayGregorian : parsed.errors.join(' ') : '支援西元、民國年，以及 12／24 小時制。';
    $('dateFeedback').classList.toggle('error', !!(state.date || state.time) && !parsed.valid);
    const checks = [['會議名稱', !!state.meetingName.trim()], ['日期與時間', parsed.valid], ['會議地點', !!state.location.trim()], ['會議主席', !!state.chair.trim()], ['召集人', !!state.convener.trim()], ['與會名冊', allParticipants().length > 0]];
    const count = checks.filter(item => item[1]).length;
    $('completionText').textContent = count + ' / 6'; $('completionBar').style.width = count / 6 * 100 + '%';
    $('completionList').innerHTML = checks.map(([label, done]) => '<li class="' + (done ? 'complete' : '') + '">' + label + '</li>').join('');
    $('transcriptCount').textContent = state.transcript.length.toLocaleString() + ' 字';
    renderTemplateChecks(); renderDeliveryPreview();
  }
  function renderFields() { fields.forEach(key => { $(key).value = state[key]; }); renderChoiceFields(); $('minutesReviewed').checked = state.minutesReviewed; $('procedureConfirmed').checked = state.procedureConfirmed; $('nextMeetingConfirmed').checked = state.nextMeetingConfirmed; renderSummary(); }
  function choiceOptions(field) {
    if (field === 'location') return MeetingFormChoices.locations.map(value => ({ value, label: value }));
    if (field === 'headerTitle') return MeetingFormChoices.committees(window.MeetingRegulations, state.personnelDirectory);
    if (field === 'proposalUnit') return MeetingFormChoices.units(state.personnelDirectory);
    return MeetingFormChoices.people(state.personnelDirectory);
  }
  function renderChoiceFields() {
    for (const field of ['chair', 'convener', 'recorder', 'headerTitle', 'location', 'proposalAuthor', 'proposalUnit']) {
      const options = choiceOptions(field), selected = MeetingFormChoices.selection(state[field], options);
      const select = $(field + 'Choice');
      select.innerHTML = '<option value="">請選擇</option>' + options.map(item => '<option value="' + esc(item.value) + '">' + esc(item.label) + '</option>').join('') + '<option value="__custom__">其他（自填）</option>';
      select.value = selected.value; $(field).hidden = !selected.custom;
    }
  }
  function choiceChanged(field) {
    const selected = $(field + 'Choice').value;
    $(field).hidden = selected !== '__custom__';
    if (selected === '__custom__') { $(field).focus(); return; }
    $(field).value = selected; fieldChanged($(field));
  }
  function renderSharedLinks() {
    $('sharedLinksList').innerHTML = state.sharedLinks.length ? state.sharedLinks.map(item => '<div class="shared-link-row"><div><a href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer">' + esc(item.label) + ' ↗</a><small>' + esc(item.url) + '</small></div><button class="text-button" data-mail-shared-link="' + esc(item.id) + '">加入郵件</button><button class="text-button" data-remove-shared-link="' + esc(item.id) + '" aria-label="移除' + esc(item.label) + '">移除</button></div>').join('') : '<p class="field-hint">尚未加入共用網址。</p>';
  }
  function addSharedLink() {
    try {
      const item = { id: uid(), label: $('sharedLinkLabel').value.trim(), url: sharedURL($('sharedLinkUrl').value) };
      sanitizeSharedLinks(state.sharedLinks.concat(item));
      if (state.sharedLinks.some(link => link.url === item.url)) throw new Error('這個共用網址已在清單中。');
      state.sharedLinks.push(item); $('sharedLinkLabel').value = ''; $('sharedLinkUrl').value = '';
      renderSharedLinks(); saveSoon(); toast('已加入共用網址。');
    } catch (error) { toast(error.message, true); }
  }
  async function copyText(value) {
    if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('瀏覽器無法自動複製，請選取文字後自行複製。');
    await navigator.clipboard.writeText(value);
  }
  function insertSharedLink(id) {
    const item = state.sharedLinks.find(link => link.id === id); if (!item) return;
    const body = state.mailBody || deliveryPlan().preview.bodyText;
    if (body.includes(item.url)) { toast('郵件內容已包含這個網址。'); return; }
    $('mailBody').value = body + '\n\n' + item.label + '：\n' + item.url; fieldChanged($('mailBody')); toast('已加入郵件草稿，請核對內容。');
  }
  function renderRegulations() {
    const data = window.MeetingRegulations;
    $('regulationReferences').innerHTML = data && data.references ? data.references.map(item => '<article class="regulation-reference"><h3><a href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer">' + esc(item.title) + ' ↗</a></h3><p>' + esc(item.summary) + '</p></article>').join('') : '<p class="field-hint">法規參考尚未載入，請開啟上方法規資料夾核對。</p>';
  }
  const polishTargets = {
    proposal: [['outline', '會議大綱'], ['subject', '提案主旨'], ['explanation', '提案說明'], ['discussion', '討論資料'], ['proposalMethod', '辦法']],
    delivery: [['mailSubject', '郵件主旨'], ['mailBody', '郵件內容']],
    minutes: [['minutesText', '會議記錄']]
  };
  function polishContext() {
    const entries = ['meetingName', 'reference', 'date', 'time', 'location', 'chair', 'convener', 'recorder', 'headerTitle'].filter(key => state[key]).map(key => [key, state[key]]);
    return entries.length ? JSON.stringify(Object.fromEntries(entries)) : '';
  }
  function cancelPolish(close) {
    if (aiDraft && aiDraft.controller) aiDraft.controller.abort();
    aiDraft = null;
    if (close) $('aiDialog').close();
  }
  function refreshPolishApply() { $('aiApply').disabled = !aiDraft || aiDraft.busy || !aiDraft.result || aiDraft.result.truncated || !$('aiReviewed').checked || !$('aiSuggestion').value.trim(); }
  function preparePolishTarget() {
    cancelPolish(false);
    const target = $('aiTarget').value || 'custom';
    let original = target === 'custom' ? '' : state[target];
    if (target === 'mailBody' && !original) original = deliveryPlan().preview.bodyText;
    if (target === 'mailSubject' && !original) original = deliveryPlan().preview.subject;
    aiDraft = { target, original, stored: state[target], project: state, context: polishContext(), result: null, controller: null, busy: false };
    $('aiOriginal').value = original; $('aiOriginal').readOnly = target !== 'custom'; $('aiSuggestion').value = ''; $('aiReviewed').checked = false;
    $('aiStart').disabled = false; $('aiTarget').disabled = false; $('aiUseRegulations').disabled = false; $('aiCancelGeneration').hidden = true; $('aiProgress').hidden = true;
    $('aiApply').textContent = target === 'custom' ? '複製建議文字' : '套用潤飾';
    const remote=window.MeetingAIServices&&MeetingAIServices.usesRemote();
    $('aiPrivacyNotice').textContent=remote?'本次會把文字與選取的參考資料傳送到所選 AI 服務。使用自己的 API 金鑰，費用依服務商計費；金鑰只暫存在本頁。建議須經核對後才會套用。':'文字在本機模型處理，長內容會自動分段；仍受裝置記憶體與模型能力影響。首次使用需要下載模型，建議須經核對後才會套用。';
    $('aiStatus').textContent = target === 'custom' ? '可貼上文字，長內容會自動分段，產生後複製結果。' : '原文不會自動修改。按「產生 AI 潤飾」開始。'; refreshPolishApply();
  }
  function openPolishDialog(section) {
    const targets = polishTargets[section] || polishTargets.proposal;
    $('aiTarget').innerHTML = targets.map(([value, label]) => '<option value="' + value + '">' + label + '</option>').join('') + '<option value="custom">自訂文字（分段貼上，只複製）</option>';
    $('aiTarget').value = targets[0][0]; preparePolishTarget(); $('aiDialog').showModal();
  }
  async function startPolish() {
    if (!aiDraft || aiDraft.busy) return;
    if (recordJob) { $('aiStatus').textContent = 'AI 正在整理會議紀錄，請等候完成或先停止整理。'; return; }
    const externalAI=window.MeetingAIServices&&MeetingAIServices.usesRemote();
    if (!externalAI&&(!window.MeetingAI || !MeetingAI.supported())) { $('aiStatus').textContent = '此瀏覽器不支援本機 AI，可在逐字稿頁選擇外部 AI 服務。'; return; }
    const request = aiDraft;
    request.original = $('aiOriginal').value;
    request.controller = new AbortController(); request.busy = true; request.result = null;
    $('aiStart').disabled = true; $('aiTarget').disabled = true; $('aiUseRegulations').disabled = true; $('aiOriginal').readOnly = true; $('aiCancelGeneration').hidden = false; $('aiProgress').hidden = false; $('aiProgress').removeAttribute('value'); $('aiReviewed').checked = false; $('aiSuggestion').value = ''; refreshPolishApply();
    const targetSection = request.target === 'custom' ? 'custom' : request.target === 'outline' ? 'outline' : ['mailBody', 'mailSubject'].includes(request.target) ? 'delivery' : request.target === 'minutesText' ? 'minutes' : 'proposal';
    const references = $('aiUseRegulations').checked && window.MeetingRegulations ? MeetingRegulations.references.map(item => item.title + '：' + item.summary).join('\n') : '';
    try {
      const result = await (externalAI?MeetingAIServices:MeetingAI).polish({ text: request.original, section: targetSection, context: request.context, referenceText: references }, { signal: request.controller.signal, onProgress: progress => {
        if (aiDraft !== request) return;
        $('aiStatus').textContent = progress.message || (progress.stage === 'loading' ? '正在下載並載入本機 AI…' : '正在產生潤飾建議…');
        if (Number.isFinite(progress.progress)) $('aiProgress').value = Math.max(0, Math.min(100, progress.progress)); else $('aiProgress').removeAttribute('value');
      } });
      if (aiDraft !== request || state !== request.project) return;
      request.result = result; $('aiSuggestion').value = result.text;
      $('aiStatus').textContent = result.truncated ? '輸出未完整完成，請縮短文字或分段處理；目前不可套用。' : 'AI 建議已產生，請逐項核對後再套用。' + (result.warning ? ' ' + result.warning : '');
    } catch (error) {
      if (aiDraft === request) $('aiStatus').textContent = '尚未修改原文：' + (error.message || String(error));
    } finally {
      if (aiDraft === request) {
        request.busy = false; request.controller = null; $('aiStart').disabled = false; $('aiTarget').disabled = false; $('aiUseRegulations').disabled = false; $('aiOriginal').readOnly = request.target !== 'custom'; $('aiCancelGeneration').hidden = true; $('aiProgress').hidden = true; refreshPolishApply();
      }
    }
  }
  async function applyPolish() {
    if (!aiDraft || aiDraft.busy || !aiDraft.result || aiDraft.result.truncated || !$('aiReviewed').checked) return;
    const value = $('aiSuggestion').value.trim(); if (!value) return;
    if (aiDraft.target === 'custom') {
      try { await copyText(value); toast('已複製潤飾建議，請貼回需要的段落。'); } catch (error) { toast(error.message, true); } return;
    }
    const sourceNow = state[aiDraft.target] || (aiDraft.target === 'mailBody' ? deliveryPlan().preview.bodyText : aiDraft.target === 'mailSubject' ? deliveryPlan().preview.subject : '');
    if (state !== aiDraft.project || state[aiDraft.target] !== aiDraft.stored || sourceNow !== aiDraft.original || polishContext() !== aiDraft.context) { toast('原文或會議基本資料已變更，請重新產生建議。', true); return; }
    const mail = ['mailSubject', 'mailBody'].includes(aiDraft.target);
    const node = $(aiDraft.target); node.value = value; fieldChanged(node); cancelPolish(true); toast(mail ? '已套用潤飾，請重新核對寄送預覽。' : '已套用潤飾，請核對後重新確認紀錄與決議。');
  }
  function sanitizeRecordDraft(input) {
    if (!input || typeof input !== 'object' || typeof input.minutesText !== 'string' || typeof input.sourceTranscript !== 'string') return null;
    const sourceLines = input.sourceTranscript.split(/\r\n|\r|\n/);
    if (!Array.isArray(input.resolutions) || input.resolutions.length > 1000 || input.resolutions.some(item => !item || typeof item.text !== 'string' || !item.text.trim() || !Number.isInteger(item.sourceLine) || item.sourceLine < 1 || item.sourceLine > sourceLines.length || typeof item.sourceText !== 'string' || !item.sourceText.trim() || !sourceLines[item.sourceLine - 1].includes(item.sourceText))) return null;
    const draft = { minutesText: input.minutesText, originalGeneratedMinutes: typeof input.originalGeneratedMinutes === 'string' ? input.originalGeneratedMinutes : input.minutesText, sourceTranscript: input.sourceTranscript, context: String(input.context || ''), originalMinutes: String(input.originalMinutes || ''), resolutionSignature: String(input.resolutionSignature || ''), truncated: input.truncated === true, warning: String(input.warning || ''), partial: input.partial === true, degraded: input.degraded === true, aiCompleted: input.aiCompleted !== false, contextRebased: input.contextRebased === true, resolutions: input.resolutions.map(item => ({ text: item.text, sourceLine: item.sourceLine, sourceText: item.sourceText })) };
    for (const key of ['failedChunks', 'fallbackChunks', 'rejectedItems', 'unprocessedSources', 'sourceCandidatesAdded', 'chunksProcessed', 'sourceLineCount', 'aiSummaryCount']) draft[key] = Number.isSafeInteger(input[key]) && input[key] >= 0 ? Math.min(input[key], 100000) : 0;
    return draft;
  }
  // Full local signature protects a draft from stale meeting changes. Only the
  // separate short summary below is supplied as background to the local model.
  function recordContext() {
    return JSON.stringify({...Object.fromEntries(['meetingName', 'reference', 'date', 'time', 'location', 'chair', 'convener', 'recorder', 'headerTitle', 'outline'].map(key => [key, state[key]])),referenceAgendas:state.referenceAgendas||[]});
  }
  function recordAIContext() {
    const compact = (value, limit) => String(value || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, limit);
    const summary = {};
    for (const key of ['meetingName', 'reference', 'date', 'time', 'location', 'chair', 'convener', 'recorder', 'headerTitle']) {
      const value = compact(state[key], 120); if (!value) continue;
      if (JSON.stringify({ ...summary, [key]: value }).length <= 1800) summary[key] = value;
    }
    const titles = MeetingCore.agendaTitles(state.outline).slice(0, 8).map(title => compact(title, 60));
    while (titles.length && JSON.stringify({ ...summary, agendaSummary: titles }).length > 1900) titles.pop();
    if (titles.length) summary.agendaSummary = titles;
    return Object.keys(summary).length ? JSON.stringify(summary) : '';
  }
  function recordResolutionSignature() {
    return JSON.stringify(state.resolutions.map(item => ({ text: item.text, previousMeetingReference: item.previousMeetingReference || '', owner: item.owner || '', dueDate: item.dueDate || '', voteFor: String(item.voteFor ?? ''), voteAgainst: String(item.voteAgainst ?? ''), outcome: item.outcome || 'pending', amendment: item.amendment || '', status: item.status || 'pending', origin: item.origin === 'manual' ? 'manual' : 'auto' })));
  }
  function recordDraftCurrent(draft) {
    return draft && draft.sourceTranscript === state.transcript && draft.context === recordContext() && draft.originalMinutes === state.minutesText && draft.resolutionSignature === recordResolutionSignature();
  }
  function recordDraftCanRebase(draft) {
    return draft && !recordJob && draft.context !== recordContext() && draft.sourceTranscript === state.transcript && draft.originalMinutes === state.minutesText && draft.resolutionSignature === recordResolutionSignature();
  }
  function recordCandidates(draft) {
    if (!draft) return [];
    const originals = new Map(draft.resolutions.map(item => [decisionKey(item.text), item]));
    const generated = typeof draft.originalGeneratedMinutes === 'string' ? draft.originalGeneratedMinutes : draft.minutesText;
    const originalKeys = new Set(MeetingCore.extractResolutions(generated, 'minutes').map(item => decisionKey(item.text)));
    const humanEdited = draft.minutesText !== generated;
    return MeetingCore.extractResolutions(draft.minutesText, 'minutes').filter(item => originals.has(decisionKey(item.text)) || humanEdited && !originalKeys.has(decisionKey(item.text))).map(item => {
      const original = originals.get(decisionKey(item.text));
      // Only an unchanged decision keeps the original transcript citation.
      // A human rewrite is supported by the current editable record instead.
      return original ? { ...original, text: item.text, sourceKind: 'transcript', origin: 'auto' } : { ...item, sourceKind: 'minutes', origin: 'manual' };
    });
  }
  function recordDraftTitle(draft) { return !draft.aiCompleted ? '來源整理草稿，AI 摘要未完成' : draft.partial ? '部分 AI 摘要已整理，仍有原文待人工整理' : '已整理，尚未套用'; }
  function renderRecordAI() {
    $('autoOrganize').checked = state.autoOrganize;
    $('organizeMinutes').disabled = !!recordJob;
    $('cancelOrganize').hidden = !recordJob;
    $('organizeProgress').hidden = !recordJob;
    const draft = state.aiRecordDraft;
    $('organizeMinutes').textContent = draft ? '重新整理紀錄與決議' : 'AI 整理紀錄與決議';
    $('viewAIRecord').hidden = !draft;
    $('aiRecordPreview').hidden = !draft;
    if (!draft) { $('applyAIRecord').disabled = true; $('recheckAIRecord').hidden = true; return; }
    if ($('aiRecordText').value !== draft.minutesText) $('aiRecordText').value = draft.minutesText;
    $('aiRecordText').readOnly = !!recordJob;
    $('aiRecordPreviewTitle').textContent = recordDraftTitle(draft);
    $('aiRecordEditorLabel').textContent = draft.aiCompleted ? '紀錄草稿（可編輯，尚未套用）' : '來源整理草稿（請人工補寫，尚未套用）';
    $('viewAIRecord').textContent = draft.aiCompleted ? '查看整理結果並核對' : '查看來源草稿並核對';
    $('applyAIRecord').textContent = draft.aiCompleted ? '套用至紀錄與決議' : '套用來源草稿與核對後決議';
    $('aiRecordQuality').textContent = [draft.partial ? '未取得合格摘要的原句仍完整保留，請逐段補寫與核對。' : '', draft.degraded ? '部分摘要經過降級處理或排除疑慮文字，請核對原文。' : '', draft.warning, draft.contextRebased ? '基本資料曾在產生草稿後更新；請重新核對名稱、時間及字號，這份草稿未重新生成。' : ''].filter(Boolean).join(' ');
    const candidates = recordCandidates(draft);
    $('aiRecordDecisions').innerHTML = candidates.length ? candidates.map((item, index) => '<details class="ai-decision-source"><summary>候選決議 ' + (index + 1) + '：' + esc(item.text) + '</summary><p>' + (item.sourceKind === 'transcript' ? '逐字稿第 ' + item.sourceLine + ' 行' : '人工編輯內容；目前紀錄草稿第 ' + item.sourceLine + ' 行（未沿用原逐字稿證據）') + '</p><blockquote>' + esc(item.sourceText) + '</blockquote></details>').join('') : '<p class="field-hint">目前草稿未辨識到明確的「決議：內容」，候選決議留空。可先核對草稿，再依原文手動補寫。</p>';
    const current = recordDraftCurrent(draft), canRebase = recordDraftCanRebase(draft);
    $('recheckAIRecord').hidden = !canRebase;
    $('aiRecordReviewed').disabled = !!recordJob || !current || draft.truncated;
    $('applyAIRecord').disabled = !!recordJob || draft.truncated || !current || !$('aiRecordReviewed').checked || !draft.minutesText.trim();
    $('aiRecordValidity').textContent = recordJob ? '正在重新整理；上一份草稿仍保留，目前不會套用或覆寫紀錄。' : draft.truncated ? '這份結果不完整，不能套用；請保留文字並重新整理。' : canRebase ? '基本資料已變更。請按下方按鈕，依目前資料重新核對這份草稿；不會重新執行模型。' : !current ? '逐字稿、現有紀錄或決議已變更，這份草稿仍保留。請先複製需要的內容，再按「重新整理紀錄與決議」。' : !draft.aiCompleted ? 'AI 摘要尚未完成；可人工整理保留的原句，核對後使用這份來源草稿。尚未套用。' : '尚未套用。請核對草稿與來源，勾選人工核對，再按套用按鈕。';
  }
  function showRecordDraft() {
    if (!state.aiRecordDraft || view !== 'record' || document.hidden) return;
    $('aiRecordPreview').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('aiRecordPreviewTitle').focus({ preventScroll: true });
  }
  function rebaseRecordAI() {
    const draft = state.aiRecordDraft;
    if (!recordDraftCanRebase(draft)) { renderRecordAI(); return; }
    draft.context = recordContext(); draft.contextRebased = true;
    $('aiRecordReviewed').checked = false; renderRecordAI(); saveSoon();
    $('organizeStatus').textContent = '已保留原草稿並更新基本資料核對基準；AI 未重新生成，請對照目前會議資料與原文重新核對後再套用。';
    showRecordDraft();
  }
  function cancelRecordAI(message) {
    const job = recordJob;
    recordJob = null;
    if (job) job.controller.abort();
    if (message) $('organizeStatus').textContent = message + (state.aiRecordDraft ? ' 上一份草稿仍保留，可查看或複製。' : '');
    renderRecordAI();
  }
  async function startRecordAI(automatic) {
    if (!state.transcript.trim()) { if (!automatic) toast('請先匯入逐字稿，或完成錄音／錄影轉錄。', true); return; }
    flushResolutionSync();
    if (aiDraft && aiDraft.busy) { $('organizeStatus').textContent = 'AI 正在潤飾其他內容，請先完成或停止潤飾，再按 AI 整理。'; return; }
    const externalAI=window.MeetingAIServices&&MeetingAIServices.usesRemote();
    if(automatic&&externalAI){$('organizeStatus').textContent='逐字稿已就緒。已選用外部 AI，請核對服務與參考議程後，按「AI 整理紀錄與決議」開始；這會傳送文字到所選服務。';return;}
    if (!externalAI&&(!window.MeetingAI || !MeetingAI.supported() || typeof MeetingAI.organize !== 'function')) { $('organizeStatus').textContent = '此瀏覽器不支援本機 AI 整理，請選擇上方外部 AI 或改用新版 Chrome／Edge；原文已保留。'; return; }
    if (recordJob) cancelRecordAI();
    const job = { project: state, transcript: state.transcript, context: recordContext(), aiContext: recordAIContext(), originalMinutes: state.minutesText, resolutionSignature: recordResolutionSignature(), controller: new AbortController() };
    recordJob = job;
    // Keep the last usable preview until a replacement is fully validated.
    $('aiRecordReviewed').checked = false;
    $('organizeStatus').textContent = '正在準備 AI 整理；原逐字稿、現有紀錄與上一份草稿都會保留。';
    $('organizeProgress').removeAttribute('value'); renderRecordAI();
    let completed = false;
    try {
      const result = await (externalAI?MeetingAIServices:MeetingAI).organize({ text: job.transcript, context: job.aiContext }, { signal: job.controller.signal, onProgress: progress => {
        if (recordJob !== job) return;
        $('organizeStatus').textContent = progress.message || 'AI 正在分段整理會議內容…';
        if (Number.isFinite(progress.progress)) $('organizeProgress').value = progress.progress; else $('organizeProgress').removeAttribute('value');
      } });
      if (recordJob !== job || state !== job.project) return;
      if (state.transcript !== job.transcript || recordContext() !== job.context || state.minutesText !== job.originalMinutes || recordResolutionSignature() !== job.resolutionSignature) { $('organizeStatus').textContent = '資料在整理期間已變更，已保留目前內容與上一份草稿；請重新整理。'; return; }
      const draft = sanitizeRecordDraft({ ...result, sourceTranscript: job.transcript, context: job.context, originalMinutes: job.originalMinutes, resolutionSignature: job.resolutionSignature });
      if (!draft || !draft.minutesText.trim() || draft.truncated) throw new Error('AI 未完整產生可使用的草稿，請縮短或分段逐字稿後重試。');
      state.aiRecordDraft = draft;
      completed = true;
      $('organizeStatus').textContent = recordDraftTitle(draft) + '；已保留原逐字稿，請查看結果、人工核對後再套用。' + (draft.warning ? ' ' + draft.warning : '');
      saveSoon(); toast(!draft.aiCompleted ? '來源草稿已保留；AI 摘要未完成，請人工核對。' : draft.partial ? '部分摘要已整理，原句已保留；請查看並核對。' : '整理草稿已產生，尚未套用；請查看並核對。');
    } catch (error) {
      if (recordJob === job) $('organizeStatus').textContent = (error.name === 'AbortError' ? '已停止 AI 整理。' : 'AI 尚未完成：' + error.message) + ' 原逐字稿與現有紀錄已保留。' + (state.aiRecordDraft ? ' 上一份草稿仍可查看與複製。' : '');
    } finally {
      if (recordJob === job) { recordJob = null; renderRecordAI(); if (completed) showRecordDraft(); }
    }
  }
  function applyRecordAI() {
    const draft = state.aiRecordDraft;
    if (recordJob || !draft || draft.truncated || !$('aiRecordReviewed').checked || !recordDraftCurrent(draft) || !draft.minutesText.trim()) { renderRecordAI(); return; }
    clearTimeout(syncTimer); syncTimer = null;
    const existing = new Map(state.resolutions.map(item => [decisionKey(item.text), item]));
    const manual = state.resolutions.filter(item => item.origin === 'manual');
    const manualKeys = new Set(manual.map(item => decisionKey(item.text)));
    const candidates = recordCandidates(draft);
    state.minutesText = draft.minutesText;
    const candidateKeys = new Set(candidates.map(item => decisionKey(item.text)));
    const retained = state.resolutions.filter(item => item.origin === 'manual' || (!candidateKeys.has(decisionKey(item.text)) && trackedResolution(item)));
    state.resolutions = candidates.filter(item => !manualKeys.has(decisionKey(item.text))).map(item => ({ id: uid(), previousMeetingReference: '', owner: '', dueDate: '', voteFor: '', voteAgainst: '', outcome: 'pending', amendment: '', ...existing.get(decisionKey(item.text)), ...item, status: 'pending' })).concat(retained);
    const wasSourceDraft = !draft.aiCompleted;
    state.aiRecordDraft = null; $('aiRecordReviewed').checked = false;
    $('minutesText').value = state.minutesText;
    invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false;
    renderResolutions(); renderRecordAI(); renderTemplateChecks(); saveSoon();
    $('organizeStatus').textContent = '已套用' + (wasSourceDraft ? '人工核對後的來源草稿' : '核對後的草稿') + '與目前候選決議；原有人工決議及已填追蹤資料的決議保留，請完成會議紀錄及每筆決議的校對。';
    toast('已套用至會議紀錄與候選決議，原逐字稿保留。');
  }
  function renderTemplateChecks() {
    const messages = MeetingTemplateRules.evaluate(state);
    const issues = messages.filter(item => item.level !== 'info');
    $('templateCheckSummary').textContent = issues.length ? '有 ' + issues.length + ' 項待補或待核對，點此查看' : '欄位檢查未發現缺漏；請再核對內容與簽章';
    $('templateCheckList').innerHTML = messages.map(item => '<li class="check-' + item.level + '"><button class="text-button" data-check-field="' + esc(item.field) + '">' + esc(item.message) + '</button></li>').join('');
    const suggestion = MeetingTemplateRules.suggestPriority(state);
    $('prioritySuggestion').textContent = suggestion ? suggestion.reason : '填入開會日及發文／提案日後，可依公版提供速別建議。';
    $('applyPriority').hidden = !suggestion || suggestion.value === state.priority;
  }
  function alignAgendaNotes() {
    const old = new Map(); state.agendaNotes.forEach(item => { if (!old.has(item.title)) old.set(item.title, []); old.get(item.title).push(item); });
    const active = MeetingCore.agendaTitles(state.outline).map(title => old.get(title)?.shift() || { id: uid(), title, body: '' });
    const activeIds = new Set(active.map(item => item.id));
    state.agendaNotes = active.concat(state.agendaNotes.filter(item => !activeIds.has(item.id) && item.body.trim()));
    return active;
  }
  function renderAgendaNotes() {
    const active = alignAgendaNotes();
    const field = (item, label) => '<label class="field agenda-note-field">' + esc(label) + '<textarea data-agenda-note="' + item.id + '" rows="3" placeholder="填寫本項結論，可一行一點；經確認無內容時填無或略">' + esc(item.body) + '</textarea></label>';
    $('agendaNoteList').innerHTML = active.length ? active.map((item, index) => field(item, (index + 1) + ' · ' + item.title)).join('') : '<p class="empty-state">先在「會議資料」填寫會議大綱，這裡就會出現各議程的結論欄。</p>';
    const old = state.agendaNotes.filter(item => !active.includes(item));
    if (old.length) $('agendaNoteList').insertAdjacentHTML('beforeend', '<details class="archived-agenda"><summary>先前議程的結論（' + old.length + ' 項，暫不放入輸出）</summary><p class="field-hint">大綱已更改，原結論仍保留。需要時可複製到目前議程。</p>' + old.map(item => field(item, item.title)).join('') + '</details>');
  }
  function openReference(type) {
    const reference = MeetingTemplateReferences[type]; if (!reference) return;
    $('referenceTitle').textContent = reference.label; $('referenceImage').src = reference.imageDataUrl; $('referenceImage').alt = reference.sourceName + '：原始教學說明與版型'; $('referenceDialog').showModal();
  }
  function selectedPersonnel() {
    return state.personnelSelection.map(selection => {
      const person = state.personnelDirectory.find(item => item.id === selection.directoryId);
      return person ? {...person,directoryId:person.id,directorySource:'personnel',category:selection.category,customCategory:selection.customCategory||''} : null;
    }).filter(Boolean);
  }
  function syncPersonnelPicker() {
    if(personnelPicker){personnelPicker.setDirectory(state.personnelDirectory);personnelPicker.setSelected(state.personnelSelection);}
    renderChoiceFields();
    const privateCount=state.personnelDirectory.filter(item=>item.email).length;
    $('personnelStatus').textContent=privateCount ? '此瀏覽器已補充 '+privateCount+' 位聯絡信箱；目前名冊共 '+state.personnelDirectory.length+' 人。' : (state.cloudSources.personnel.lastUpdated ? '已載入 ' : '已內建 ')+state.personnelDirectory.length+' 位姓名、職稱、班級與學號；信箱由本機補充。';
  }
  function personnelChanged(next) {
    try {
      const merged=MeetingPersonnel.mergeSelection(state.participants,next);
      state.personnelSelection=next.map(item=>({directoryId:item.directoryId||item.id,category:item.category,customCategory:item.customCategory||''}));
      state.participants=merged; invalidateCompletion(); state.minutesReviewed=false; $('minutesReviewed').checked=false;
      renderRoster();renderSummary();renderDeliveryContacts();if(view==='preview')renderPreview();saveSoon();
    }catch(error){syncPersonnelPicker();toast(error.message,true);}
  }
  async function importPersonnel(file) {
    if(!file)return;
    try{
      if(file.size>5*1024*1024)throw new Error('人事資料單檔上限5MB。');
      const ext=file.name.split('.').pop().toLowerCase();let entries=[],warnings=[];
      if(ext==='json')entries=MeetingPersonnel.normalizeDirectory(JSON.parse(await file.text()));
      else if(ext==='xlsx'){
        const XLSX=await loadExcelLibrary(), workbook=XLSX.read(await file.arrayBuffer(),{type:'array'});
        for(const name of workbook.SheetNames){
          try{const result=MeetingPersonnelImport.parseRows(XLSX.utils.sheet_to_json(workbook.Sheets[name],{header:1,defval:'',raw:false}));entries.push(...result.entries);warnings.push(...result.warnings);}
          catch(error){warnings.push('工作表「'+name+'」：'+error.message);}
        }
      }else if(['csv','tsv'].includes(ext)){
        const result=MeetingCore.parseRoster(await readText(file),ext);if(result.errors.length)throw new Error(result.errors.join(' '));entries=result.participants;warnings=result.warnings;
      }else throw new Error('請使用 JSON、CSV、TSV 或 XLSX 人事資料。');
      if(!entries.length)throw new Error('沒有讀到人員資料。'+warnings.slice(0,2).join(' '));
      const directory=MeetingPersonnel.mergeDirectory(state.personnelDirectory,entries);
      const previousSelected=selectedPersonnel();
      state.personnelDirectory=directory;
      for(const chosen of previousSelected){
        const enriched=directory.find(item=>item.id===chosen.id);
        if(!enriched)continue;
        for(const manual of state.participants.filter(item=>!item.directoryId&&item.name===chosen.name&&item.role===chosen.role&&(item.unit||'')===(chosen.unit||''))){
          const previousUnit=manual.unit||'';
          for(const key of ['unit','className','studentId','email'])if(!manual[key]&&enriched[key])manual[key]=enriched[key];
          for(const contact of state.deliveryContacts)if(!contact.directoryId&&contact.name===manual.name&&contact.unit===previousUnit&&contact.category===manual.category)contact.unit=manual.unit||'';
        }
      }
      for(const contact of state.deliveryContacts){
        if(!contact.directoryId){const person=state.participants.find(item=>item.directoryId&&item.name===contact.name&&item.unit===contact.unit&&item.category===contact.category);if(person)contact.directoryId=person.directoryId;}
      }
      state.participants=MeetingPersonnel.mergeSelection(state.participants,selectedPersonnel());
      invalidateCompletion();state.minutesReviewed=false;$('minutesReviewed').checked=false;syncPersonnelPicker();renderRoster();renderSummary();renderDeliveryContacts();saveSoon();
      toast('已在此瀏覽器補充人事資料，不會上傳。'+warnings.slice(0,2).join(' '),!!warnings.length);
      return {count:entries.length};
    }catch(error){toast('人事匯入失敗：'+error.message,true);}finally{$('personnelFile').value='';}
  }
  function cloudNode(kind, suffix) { return $('cloud' + (kind === 'personnel' ? 'Personnel' : 'Numbers') + suffix); }
  function abortCloudSource(kind) {
    if (cloudRequests[kind]) cloudRequests[kind].controller.abort();
    cloudRequests[kind] = null;
  }
  function stopCloudSources() {
    clearTimeout(cloudTimer); cloudTimer = null;
    for (const kind of ['personnel', 'numbers']) abortCloudSource(kind);
  }
  function renderCloudNumberHint() {
    const source = state.cloudSources.numbers;
    const item = source.entries.find(entry => entry.reference === $('cloudNumberChoice').value);
    const stale = source.url && source.loadedUrl !== source.url;
    $('cloudNumberApply').disabled = !item || !!stale;
    if (stale && source.entries.length) { $('cloudNumberHint').textContent = '目前顯示前次來源的清單；新連結成功更新後才可套用字號。'; return; }
    $('cloudNumberHint').textContent = item ? [item.meetingName, item.status && '狀態：' + item.status, item.date && '日期：' + item.date].filter(Boolean).join('／') + '。套用只會填入字號，不會在雲端預約或核發。' : '字號表為唯讀清單；請核對後套用，不會自動覆寫正在編輯的會議，也不會預約或核發字號。';
  }
  function renderCloudSources(updateInputs) {
    for (const kind of ['personnel', 'numbers']) {
      const source = state.cloudSources[kind], busy = !!cloudRequests[kind];
      if (updateInputs) { cloudNode(kind, 'Url').value = source.url; cloudNode(kind, 'Auto').checked = source.auto; }
      cloudNode(kind, 'Refresh').disabled = busy;
      cloudNode(kind, 'Refresh').textContent = busy ? '讀取中…' : '立即更新';
      cloudNode(kind, 'Open').hidden = !source.url;
      if (source.url) cloudNode(kind, 'Open').href = source.url;
      else cloudNode(kind, 'Open').removeAttribute('href');
      const status = cloudNode(kind, 'Status');
      const time = source.lastUpdated ? new Date(source.lastUpdated).toLocaleString('zh-TW', { hour12: false }) : '';
      const previous = time ? '上次成功更新：' + time + '，共 ' + source.count + ' 筆。' : '尚未成功讀取雲端資料。';
      status.textContent = busy ? '正在讀取雲端來源…' : source.lastError ? '更新失敗：' + source.lastError + ' ' + previous + ' 原有資料已保留。' : !source.url ? '尚未設定連結。' + (time ? '保留前次已讀取的資料。' : '') : source.loadedUrl !== source.url ? '連結已儲存，等待讀取。前次成功的資料已保留。' : previous + (source.auto ? ' 網頁開啟時每 5 分鐘檢查。' : ' 可按「立即更新」取得最新資料。');
      status.classList.toggle('error', !!source.lastError);
    }
    const chosen = $('cloudNumberChoice').value;
    const entries = state.cloudSources.numbers.entries;
    $('cloudNumberChoice').innerHTML = '<option value="">' + (entries.length ? '選擇要套用的會議字號' : '先連結會議字號資料') + '</option>' + entries.map(item => '<option value="' + esc(item.reference) + '">' + esc([item.reference, item.meetingName, item.status].filter(Boolean).join(' ／ ')) + '</option>').join('');
    $('cloudNumberChoice').value = entries.some(item => item.reference === chosen) ? chosen : '';
    renderCloudNumberHint();
  }
  function applyCloudPersonnel(entries) {
    const imported = MeetingPersonnel.normalizeDirectory(entries);
    if (!imported.length) throw new Error('雲端人事名冊沒有可使用的人員。');
    const before = state.personnelDirectory, used = new Set();
    const directory = imported.map(person => {
      let previous = before.find(item => item.id === person.id);
      if (previous && previous.name !== person.name) throw new Error('人事識別碼與前次姓名不符，請確認雲端名冊。');
      if (!previous && person.studentId) previous = before.find(item => item.studentId === person.studentId && item.name === person.name);
      const compatibleStudent = item => !item.studentId || !person.studentId || item.studentId === person.studentId;
      if (!previous) previous = before.find(item => item.name === person.name && item.role === person.role && compatibleStudent(item));
      if (!previous) { const sameName = before.filter(item => item.name === person.name && compatibleStudent(item)); if (sameName.length === 1) previous = sameName[0]; }
      const entry = { ...person, id: previous ? previous.id : person.id, email: person.email || (previous && previous.email) || '' };
      if (used.has(entry.id)) throw new Error('雲端人員對應到重複身分，請檢查姓名、學號與識別碼。');
      used.add(entry.id); return entry;
    });
    const byId = new Map(directory.map(item => [item.id, item]));
    const contacts = state.deliveryContacts.map(item => ({ ...item }));
    const participants = state.participants.map(person => {
      const entry = person.directorySource === 'personnel' && byId.get(person.directoryId);
      if (!entry) {
        const retained = { ...person };
        if (person.directorySource === 'personnel') {
          for (const contact of contacts) if (contact.directoryId === person.directoryId) { contact.directoryId = ''; contact.name = person.name; contact.unit = person.unit || ''; contact.category = person.category; }
          delete retained.directoryId; delete retained.directorySource;
        }
        return retained;
      }
      return { ...person, name: entry.name, role: entry.role, unit: entry.unit, className: entry.className, studentId: entry.studentId, email: entry.email || person.email || '' };
    });
    const changed = JSON.stringify(participants) !== JSON.stringify(state.participants);
    state.personnelDirectory = directory;
    state.personnelSelection = state.personnelSelection.filter(item => byId.has(item.directoryId));
    state.participants = participants;
    state.deliveryContacts = contacts;
    if (changed) { invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false; }
    syncPersonnelPicker(); renderRoster(); renderSummary(); renderDeliveryContacts();
    if (view === 'preview') renderPreview();
  }
  async function parseCloudWorkbook(bytes) {
    const XLSX = await loadExcelLibrary();
    const workbook = XLSX.read(bytes, { type: 'array', cellDates: false });
    return workbook.SheetNames.map(name => XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: '', raw: false }));
  }
  async function refreshCloudSource(kind, manual) {
    const source = state.cloudSources[kind];
    if (!source.url || cloudRequests[kind]) return;
    const request = { controller: new AbortController(), project: state, url: source.url };
    cloudRequests[kind] = request; renderCloudSources(false);
    try {
      const result = await MeetingCloudSources.load(request.url, { kind, signal: request.controller.signal, parseWorkbook: parseCloudWorkbook });
      if (cloudRequests[kind] !== request || state !== request.project || source.url !== request.url) return;
      if (kind === 'personnel') applyCloudPersonnel(result.entries);
      else state.cloudSources.numbers.entries = result.entries.map(item => ({ ...item }));
      source.loadedUrl = request.url; source.count = result.entries.length;
      source.lastUpdated = new Date().toISOString(); source.lastChecked = source.lastUpdated; source.lastError = '';
      if (kind === 'personnel') syncPersonnelPicker();
      const warnings = Array.isArray(result.warnings) ? result.warnings : [];
      if (manual || warnings.length) toast((kind === 'personnel' ? '人事名冊' : '會議字號清單') + '已更新，共 ' + source.count + ' 筆。' + warnings.slice(0, 2).join(' '), !!warnings.length);
    } catch (error) {
      if (cloudRequests[kind] !== request || state !== request.project) return;
      source.lastChecked = new Date().toISOString(); source.lastError = String(error.message || error).slice(0, 500);
      if (manual) toast('雲端更新失敗，原有資料已保留：' + source.lastError, true);
    } finally {
      if (cloudRequests[kind] === request) { cloudRequests[kind] = null; renderCloudSources(false); saveSoon(); scheduleCloudSources(); }
    }
  }
  async function connectCloudSource(kind, refresh) {
    try {
      const url = cloudNode(kind, 'Url').value.trim();
      if (!url) throw new Error('請先貼上雲端資料連結。');
      MeetingCloudSources.normalizeURL(url);
      const source = state.cloudSources[kind];
      if (source.url !== url) {
        abortCloudSource(kind); source.url = url; source.lastChecked = ''; source.lastError = '';
      }
      source.auto = cloudNode(kind, 'Auto').checked;
      renderCloudSources(true); saveSoon(); scheduleCloudSources();
      if (refresh !== false) await refreshCloudSource(kind, true);
    } catch (error) { toast(error.message || String(error), true); renderCloudSources(true); }
  }
  function disconnectCloudSource(kind) {
    abortCloudSource(kind);
    Object.assign(state.cloudSources[kind], { url: '', auto: false, lastError: '' });
    renderCloudSources(true); saveSoon(); scheduleCloudSources();
    toast('已解除雲端連結，保留目前已讀取的資料。');
  }
  function scheduleCloudSources() {
    clearTimeout(cloudTimer); cloudTimer = null;
    if (!ready || !['personnel', 'numbers'].some(kind => state.cloudSources[kind].url && state.cloudSources[kind].auto)) return;
    cloudTimer = setTimeout(() => { cloudTimer = null; autoRefreshCloudSources(false); }, CLOUD_INTERVAL);
  }
  function autoRefreshCloudSources(force) {
    if (document.hidden) { scheduleCloudSources(); return; }
    for (const kind of ['personnel', 'numbers']) {
      const source = state.cloudSources[kind];
      if (source.url && source.auto && (force || !source.lastChecked || Date.now() - Date.parse(source.lastChecked) >= CLOUD_INTERVAL)) refreshCloudSource(kind, false);
    }
    scheduleCloudSources();
  }
  function applyCloudNumber() {
    if (state.cloudSources.numbers.url && state.cloudSources.numbers.loadedUrl !== state.cloudSources.numbers.url) return;
    const item = state.cloudSources.numbers.entries.find(entry => entry.reference === $('cloudNumberChoice').value);
    if (!item) return;
    state.reference = item.reference; state.issueNumber = item.issueNumber;
    $('reference').value = state.reference; $('issueNumber').value = state.issueNumber;
    state.procedureConfirmed = false; $('procedureConfirmed').checked = false;
    invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false;
    renderSummary(); renderDeliveryPreview(); if (view === 'preview') renderPreview(); saveSoon();
    toast('已套用會議字號；請依單位流程確認核發，雲端表未被修改。');
  }
  function renderRoster() {
    $('rosterContainer').hidden = !state.participants.length;
    $('rosterRows').innerHTML = state.participants.map((person, index) => '<tr><td>' + esc(person.name) + '</td><td><small>' + esc([person.className, person.studentId].filter(Boolean).join('／')) + '</small></td><td>' + esc(person.unit || '—') + '</td><td>' + esc(person.role || '—') + '</td><td><select data-roster-index="' + index + '" aria-label="' + esc(person.name) + '身分">' + [['present', '出席'], ['observer', '列席']].map(([value, label]) => '<option value="' + value + '"' + (person.category === value ? ' selected' : '') + '>' + label + '</option>').join('') + '</select>' +'</td><td><input type="checkbox" data-roster-copy="'+index+'" aria-label="'+esc(person.name)+'副本"'+((person.copy||String(state.copyRecipients||'').split(/[\r\n,，、;；]+/).map(s=>s.trim()).includes(person.name)||person.category==='present_copy')?' checked':'')+'></td><td><button class="icon-button" data-remove-person="' + index + '" aria-label="移除' + esc(person.name) + '">×</button></td></tr>').join('');
  }
  function renderAttachments() {
    $('attachmentList').innerHTML = MeetingMaterials.renderList(state.attachments);
    const info = MeetingMaterials.summary(state.attachments);
    $('materialSummary').textContent = info.count + ' 份 · ' + sizeText(info.totalBytes);
    $('downloadMaterials').disabled = !state.attachments.some(item => item.blob instanceof Blob);
    renderDeliveryPreview();
  }
  function deliveryOptions() {
    return {requestedAccount:'ntut_sc@mail.ntut.edu.tw',to:state.mailTo,cc:state.mailCc,bcc:state.mailBcc,subject:state.mailSubject,bodyText:state.mailBody,attachmentIds:state.attachments.filter(item => item.selectedForMail !== false).map(item => item.id),completed:state.meetingCompleted,connected:deliveryConnection.canSend};
  }
  function deliveryPlan() { return MeetingDelivery.createPlan({...state,participants:allParticipants()},deliveryOptions()); }
  const dispatchKey = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  function dispatchFolder(value) {
    try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'drive.google.com' && !url.port && !url.username && !url.password && /^\/drive\/(?:u\/\d+\/)?folders\/[A-Za-z0-9_-]+\/?$/.test(url.pathname) ? url.href : ''; } catch (_) { return ''; }
  }
  function sanitizeDispatchReceipt(raw) {
    if (!raw || !dispatchKey(raw.fingerprint)) return null;
    const text = (key, max) => typeof raw[key] === 'string' ? raw[key].slice(0, max) : '';
    const status = ['preparing','processing','archived','sent','uncertain','failed'].includes(raw.status) ? raw.status : 'uncertain';
    return { fingerprint: raw.fingerprint, status, phase: text('phase', 40), meetingName: text('meetingName', 500), reference: text('reference', 300), folderUrl: dispatchFolder(raw.folderUrl), messageId: text('messageId', 500), sentAt: text('sentAt', 100), updatedAt: text('updatedAt', 100), message: text('message', 2000), deliveryMode: raw.deliveryMode === 'drive_link' ? 'drive_link' : 'attachments', safeToRetry: ['failed','archived'].includes(status) && raw.safeToRetry === true, duplicate: raw.duplicate === true, formChanged: raw.formChanged === true };
  }
  function sanitizeDispatchHistory(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).slice(-1000).map(sanitizeDispatchReceipt).filter(item => item && !seen.has(item.fingerprint) && seen.add(item.fingerprint));
  }
  function storeDispatchReceipt(result, metadata, confirmed) {
    const receipt = sanitizeDispatchReceipt({ ...metadata, ...result });
    if (!receipt) return;
    state.cloudDispatch = receipt;
    state.dispatchHistory = [...state.dispatchHistory.filter(item => item.fingerprint !== receipt.fingerprint), { ...receipt }].slice(-1000);
    if (confirmed) verifiedDispatchKeys.add(receipt.fingerprint);
    renderDeliveryPreview(); saveSoon();
  }
  function deliverySignature() {
    return JSON.stringify({fields:fields.map(key=>[key,state[key]]),participants:allParticipants(),resolutions:state.resolutions,stamps:state.stamps,agendaNotes:state.agendaNotes,attachments:state.attachments.map(({blob,base64,...item})=>item),minutesReviewed:state.minutesReviewed,procedureConfirmed:state.procedureConfirmed,nextMeetingConfirmed:state.nextMeetingConfirmed});
  }
  function cloneDeliveryData(value) {
    if (value instanceof Blob || value === null || typeof value !== 'object') return value;
    return Array.isArray(value) ? value.map(cloneDeliveryData) : Object.fromEntries(Object.entries(value).map(([key,item])=>[key,cloneDeliveryData(item)]));
  }
  function googleReturnMessage() {
    const match = String(window.location && window.location.search || '').match(/[?&]google=([^&]*)/);
    if (!match) return '';
    if (match[1] === 'connected') return 'Google 授權已返回；正在確認連線。此次不會自動寄送，請核對後重新勾選「會議資料已完成」。';
    const code = String(window.location.search || '').match(/[?&]google_error=([A-Z_]+)/);
    const messages = { ACCOUNT_MISMATCH: '請使用指定的 ntut_sc@mail.ntut.edu.tw 帳號授權。', SCOPES_MISSING: 'Google 授權未包含所需的雲端硬碟與 Gmail 權限，請重新連結。', OFFLINE_REQUIRED: '未取得可持續使用的 Google 授權，請重新連結並完成同意。', AUTH_CANCELLED: 'Google 授權未完成，可稍後重新連結。', ACCESS_DENIED: 'Google 授權未完成，可稍後重新連結。', OAUTH_STATE_INVALID: '這次授權已過期或已使用，請重新連結 Google 帳號。', ACCOUNT_OWNED: '此學校帳號已由承辦人連結，請使用原網站登入身分操作。', TOKEN_UNAVAILABLE:'網站目前無法完成 Google 授權連線。請按「檢查 Google 連線」，完成後再重新連結。', PROFILE_UNAVAILABLE:'Google 授權已返回，但網站未能確認學校帳號。請先按「檢查 Google 連線」，再重新連結。', REFRESH_UNAVAILABLE:'網站暫時無法更新 Google 授權。請先按「檢查 Google 連線」，再重新連結；目前未啟動新的寄送。', UNAVAILABLE:'網站暫時無法連上 Google。請先按「檢查 Google 連線」，再重新連結。', TOKEN_INVALID:'Google 授權未完成，請重新連結指定學校帳號。', TOKEN_REDIRECT:'Google 授權連線收到非預期回應。請先按「檢查 Google 連線」，再重新連結。', PROFILE_REDIRECT:'確認學校帳號時收到非預期回應。請先按「檢查 Google 連線」，再重新連結。', REFRESH_REDIRECT:'更新 Google 授權時收到非預期回應。請先按「檢查 Google 連線」，再重新連結；目前未啟動新的寄送。' };
    return messages[code && code[1].replace(/^GOOGLE_/, '')] || 'Google 連結尚未完成，請查看下方連線狀態後重新連結。';
  }
  function renderGoogleDiagnostics() {
    $('checkGoogleConnection').disabled=!!diagnosticsRequest || !window.MeetingCloudDelivery;
    $('googleDiagnosticsPanel').hidden=!googleDiagnostics && !diagnosticsRequest;
    $('googleDiagnosticsStatus').textContent=diagnosticsRequest?'正在檢查 Google 連線，請稍候…':googleDiagnostics ? googleDiagnostics.message : '';
    const labels={token:'Google 登入與授權',profile:'學校帳號確認',drive:'Google 雲端硬碟',gmail:'Gmail'};
    const descriptions={timeout:'等待逾時',network:'暫時無法連線',runtime:'暫時無法完成檢查',redirect:'非預期重新導向','':'未取得連線回應'};
    // Use text nodes only: no provider response text or markup is rendered.
    const list=$('googleDiagnosticsResults');list.textContent='';
    if (!diagnosticsRequest && googleDiagnostics) for(const item of googleDiagnostics.services){const row=document.createElement('li');row.textContent=labels[item.service]+'：'+(item.reachable && item.category===''?'可連線':descriptions[item.category]||'未取得連線回應');list.append(row);}
  }
  async function checkGoogleConnection() {
    if(diagnosticsRequest)return diagnosticsRequest;
    if(!window.MeetingCloudDelivery || typeof MeetingCloudDelivery.diagnostics!=='function'){toast('連線檢查尚未就緒，請重新整理網頁再試。',true);return;}
    if(!deliveryConnection.signedIn){googleDiagnostics={ok:false,services:[],message:'請先按「承辦人登入」，再檢查 Google 連線。'};renderGoogleDiagnostics();return;}
    diagnosticsRequest=(async()=>{
      try{googleDiagnostics=await MeetingCloudDelivery.diagnostics();}
      catch(_){googleDiagnostics={ok:false,services:[],message:'暫時無法取得檢查結果。請稍後再試；這次檢查沒有寄信或變更會議資料。'};}
      finally{diagnosticsRequest=null;renderGoogleDiagnostics();}
    })();
    renderGoogleDiagnostics();return diagnosticsRequest;
  }
  async function refreshDeliveryConnection(options) {
    options = options || {};
    if (!window.MeetingCloudDelivery) { renderDeliveryPreview(); return deliveryConnection; }
    if (connectionRequest) return connectionRequest;
    if (!options.force && Date.now() - lastConnectionCheck < 15000) return deliveryConnection;
    connectionRequest = (async () => {
      try { deliveryConnection = MeetingCloudDelivery.accountStatus(await MeetingCloudDelivery.status()); }
      catch (_) { deliveryConnection = { configured:false,signedIn:false,connected:false,canSend:false,message:'連線狀態查詢失敗；尚未開始新的歸檔或寄送，可按「重新檢查連線」。' }; }
      finally { lastConnectionCheck = Date.now(); connectionRequest = null; renderDeliveryPreview(); if(window.MeetingWorkspace)MeetingWorkspace.connectionChanged(); }
      if (options.lookup !== false && deliveryConnection.canSend && state.cloudDispatch && !dispatchJob) await checkDispatchStatus(false);
      return deliveryConnection;
    })();
    return connectionRequest;
  }
  async function checkDispatchStatus(notify) {
    const project = state, receipt = state.cloudDispatch;
    if (!window.MeetingCloudDelivery || !receipt || !deliveryConnection.canSend || dispatchJob || dispatchLookup) return;
    dispatchLookup = receipt.fingerprint; renderDeliveryPreview();
    try {
      const result = await MeetingCloudDelivery.lookup(receipt.fingerprint);
      if (state !== project || !state.cloudDispatch || state.cloudDispatch.fingerprint !== receipt.fingerprint) return;
      if (result.status === 'not_found') {
        verifiedDispatchKeys.delete(receipt.fingerprint);
        storeDispatchReceipt({ ...receipt,status:'uncertain',phase:'not_found',safeToRetry:false,message:'伺服器尚無可確認的寄送紀錄。請先檢查 Gmail 寄件備份；不會自動重寄。' }, receipt, false);
      } else storeDispatchReceipt(result, receipt, true);
      if (notify) toast(result.status === 'sent' ? '伺服器已確認寄出。' : '已查詢寄送結果，請查看下方狀態。');
    } catch (_) { if (notify) toast('無法確認寄送結果，請稍後再次查詢並檢查 Gmail 寄件備份。不要重複寄送。',true); }
    finally { dispatchLookup = null; renderDeliveryPreview(); }
  }
  async function startCloudDispatch(expectedKey) {
    if (dispatchJob) { toast('歸檔與寄送已在處理中，取消勾選不會取消已開始的工作。',true); return; }
    flushResolutionSync();
    const plan = deliveryPlan();
    if (!plan.canPrepare) { toast('尚未寄出：'+plan.errors.join(' '),true); renderDeliveryPreview(); return; }
    if (!window.MeetingCloudDelivery || !deliveryConnection.canSend) { toast('尚未上傳或寄出。請由授權承辦人登入並連結指定 Google 帳號，再取消並重新勾選完成。',true); return; }
    if (expectedKey && (!state.cloudDispatch || !state.cloudDispatch.safeToRetry || !verifiedDispatchKeys.has(expectedKey))) return;
    // Freeze the explicitly completed form before any asynchronous work begins.
    const job = {project:state,data:cloneDeliveryData(documentData()),options:cloneDeliveryData(deliveryOptions()),signature:deliverySignature(),stage:'正在產生六份 Word 與附件清單…'};
    dispatchJob = job; renderDeliveryPreview();
    let key = '', posted = false, prior = null;
    try {
      let packaged = await MeetingDelivery.buildPackage(job.data,job.options); key = packaged.fingerprint;
      if (!dispatchKey(key)) throw new Error('資料包寄送識別碼無效。');
      if (expectedKey && key !== expectedKey) throw new Error('表單已與原寄送資料不同。請核對目前資料後，取消並重新勾選「會議資料已完成」。');
      job.stage = '正在確認連線與是否已寄送相同資料…'; renderDeliveryPreview();
      await refreshDeliveryConnection({force:true,lookup:false});
      if (!deliveryConnection.canSend) throw new Error('Google 連線或承辦權限已失效；尚未開始上傳，請重新登入並連結。');
      prior = state.dispatchHistory.find(item=>item.fingerprint===key) || (state.cloudDispatch && state.cloudDispatch.fingerprint===key ? state.cloudDispatch : null);
      const existing = await MeetingCloudDelivery.lookup(key);
      const metadata = {fingerprint:key,meetingName:job.data.meetingName,reference:job.data.reference,formChanged:job.signature!==deliverySignature()};
      if (existing.status !== 'not_found') {
        storeDispatchReceipt(existing,metadata,true);
        if (existing.status === 'sent' || existing.status === 'processing' || existing.status === 'uncertain' || !existing.safeToRetry) { toast(existing.status==='sent'?'相同資料已寄出，這次不會重寄。':'此份資料已有寄送工作，請查詢結果，勿重複寄送。',existing.status!=='sent'); return; }
      } else if (prior && prior.phase !== 'not_started') {
        storeDispatchReceipt({...prior,status:'uncertain',safeToRetry:false,message:'此份資料曾啟動寄送，但目前查不到確定結果。請檢查 Gmail 寄件備份；不會自動重寄。'},metadata,false); return;
      }
      if (!window.MeetingPDFFonts) throw Error('PDF 字型工具尚未載入，請重新整理網站。');
      packaged = await MeetingPDFFonts.prepareDispatch(packaged,{onProgress:progress=>{job.stage=progress.message;renderDeliveryPreview();}});
      // Persist the idempotency key before POST, so a reload only looks up the same job.
      storeDispatchReceipt({status:'processing',phase:'uploading',safeToRetry:false,message:'正在上傳六寶與附件，等待雲端歸檔及寄送確認。'},metadata,false);
      await persist();
      posted = true;
      let result = await MeetingCloudDelivery.dispatch(packaged,{onProgress:progress=>{job.stage=progress.message;renderDeliveryPreview();}});
      if (result.status === 'uncertain') {
        try { const readback = await MeetingCloudDelivery.lookup(key); if (readback.status !== 'not_found') result = readback; } catch (_) { /* No POST retry after an uncertain result. */ }
      }
      storeDispatchReceipt(result,{...metadata,formChanged:job.signature!==deliverySignature()},result.status!=='uncertain'||!!result.folderUrl||!!result.messageId);
      toast(result.status==='sent'?'六寶與附件已歸檔，伺服器已確認寄出。':result.status==='failed'||result.status==='archived'?'歸檔寄送尚未完成，請查看狀態與可用的重試操作。':'寄送結果尚未確認，請查詢結果並檢查 Gmail 寄件備份，勿重複寄送。',result.status!=='sent');
    } catch(error) {
      if (key && (!expectedKey || key===expectedKey)) storeDispatchReceipt(prior && prior.phase!=='not_started' && !posted ? {...prior,message:'無法確認既有寄送結果，請查詢並檢查 Gmail 寄件備份，勿重複寄送。',safeToRetry:false} : {fingerprint:key,status:posted?'uncertain':'failed',phase:posted?'uncertain':'not_started',safeToRetry:!posted,message:error.message||'歸檔寄送未完成。'},{meetingName:job.data.meetingName,reference:job.data.reference,formChanged:job.signature!==deliverySignature()},!posted&&!prior);
      toast((posted?'寄送結果尚未確認，請勿重複寄送。':'尚未開始上傳或寄出。')+' '+(error.message||'請稍後再試。'),true);
    } finally { dispatchJob = null; renderDeliveryPreview(); saveSoon(); if(window.MeetingWorkspace)MeetingWorkspace.refreshHistory(); }
  }
  function renderDeliveryContacts() {
    $('deliveryContacts').innerHTML = allParticipants().map((person,index) => '<tr><td>'+esc(person.name)+'</td><td>'+({present:'出席',observer:'列席',copy:'副本',present_copy:'出席',custom:person.customCategory||'出席'})[person.category]+'</td><td><input class="delivery-contact" type="email" autocomplete="off" data-delivery-contact="'+index+'" aria-label="'+esc(person.name)+'電子郵件" value="'+esc(person.email||'')+'" placeholder="請輸入電子郵件"></td></tr>').join('') || '<tr><td colspan="3">先加入與會人員名冊或手動輸入姓名。</td></tr>';
    renderDeliveryPreview();
  }
  function renderDeliveryPreview() {
    if (!window.MeetingDelivery) return;
    const plan = deliveryPlan();
    $('deliveryTo').textContent = plan.preview.to.join('、') || '未指定（與會人員預設列於 CC）';
    $('deliveryCc').textContent = plan.preview.cc.join('、') || '無';
    $('deliveryBcc').textContent = plan.preview.bcc.join('、') || '無';
    $('deliverySubject').textContent = plan.preview.subject;
    $('deliveryBody').textContent = plan.preview.bodyText;
    $('deliveryFiles').textContent = '寄出 6 份 PDF ＋ ' + plan.materials.length + ' 份勾選原始附件；歸檔同時保留 6 份 Word、PDF 與寄送紀錄。';
    $('deliveryChecks').innerHTML = plan.errors.concat(plan.warnings).map(message => '<li>'+esc(message)+'</li>').join('');
    $('meetingCompleted').checked = state.meetingCompleted;
    const connected = deliveryConnection.canSend, receipt = state.cloudDispatch, confirmed = receipt && verifiedDispatchKeys.has(receipt.fingerprint);
    $('deliveryConnectionPill').textContent = connected ? '承辦人已連線' : deliveryConnection.configured ? '尚未授權寄件' : '尚未接通';
    $('deliveryConnectionMessage').textContent = deliveryConnection.message || (connected ? '指定 Google 帳號與承辦權限已確認。核對下方內容後，勾選完成會實際歸檔並寄出。' : '只有授權承辦人可連結指定帳號並寄送；所有人仍可填寫、匯出與下載資料包。');
    $('accountConnection').textContent = connected ? '已確認 '+deliveryConnection.account+'；可使用雲端歸檔與寄送。' : '此欄只顯示指定帳號，尚未確認此瀏覽器可寄件。';
    $('signInForDelivery').hidden = !deliveryConnection.configured || deliveryConnection.signedIn;
    $('connectGoogle').hidden = !deliveryConnection.configured || !deliveryConnection.signedIn || connected;
    $('refreshDeliveryConnection').disabled = !!connectionRequest;
    const authMessage=googleReturnMessage();$('googleAuthNotice').textContent=authMessage;$('googleAuthNotice').hidden=!authMessage||connected;
    renderGoogleDiagnostics();
    $('meetingCompleted').checked = state.meetingCompleted;
    $('dispatchProgress').hidden = !dispatchJob;
    $('deliveryStatus').textContent = dispatchJob ? dispatchJob.stage+' 使用的是勾選完成當下的資料，取消勾選不會取消已開始的工作。' : !connected ? (receipt ? '目前未啟動新的歸檔或寄送。先前寄送紀錄請見下方，需由承辦人連線後查詢確認。' : state.meetingCompleted ? '已標記資料完成；尚未上傳或寄出。連線後請核對資料，取消並重新勾選完成，才會啟動新的歸檔與寄送。' : '尚未確認承辦人連線；目前不會因勾選完成而寄送。') : state.meetingCompleted ? '已標記完成。載入頁面、登入返回或查詢連線都不會自動啟動寄送；請以下方伺服器結果為準。' : '核對收件人、六寶及附件後，勾選「會議資料已完成」會立即歸檔並寄出一次。';
    $('cloudDispatchResult').hidden = !receipt;
    const labels = {preparing:'正在準備資料',processing:'雲端工作處理中，尚未確認寄出',archived:'已歸檔，尚未確認寄出',sent:'伺服器已確認寄出',uncertain:'寄送結果尚未確認，請檢查 Gmail 寄件備份，勿重複寄送',failed:'歸檔或寄送失敗，尚未完成'};
    $('dispatchResultText').textContent = receipt ? (confirmed ? labels[receipt.status] : '本機保存的寄送紀錄，需由承辦人查詢伺服器確認')+'。'+(receipt.message||'') : '';
    const showFolder = confirmed && receipt.folderUrl;
    $('dispatchFolderLink').hidden = !showFolder;
    if (showFolder) $('dispatchFolderLink').href = receipt.folderUrl; else $('dispatchFolderLink').removeAttribute('href');
    $('dispatchMessageId').textContent = confirmed && receipt.messageId ? 'Gmail 郵件識別碼：'+receipt.messageId : '';
    $('dispatchSnapshotWarning').textContent = receipt && receipt.formChanged ? '目前表單已變更；上述結果屬於勾選完成當下的資料，並未寄送後來的修改。' : '';
    $('checkDispatchStatus').hidden = !receipt;
    $('checkDispatchStatus').disabled = !connected || !!dispatchJob || !!dispatchLookup;
    $('sendMeeting').hidden = !(receipt && confirmed && receipt.safeToRetry && ['failed','archived'].includes(receipt.status));
    $('sendMeeting').disabled = !connected || !!dispatchJob || !plan.canPrepare;
    $('downloadDelivery').disabled = !plan.canPrepare;
  }
  function invalidateCompletion() { state.meetingCompleted = false; if (state.cloudDispatch) state.cloudDispatch.formChanged = true; $('meetingCompleted').checked = false; if (ready) renderDeliveryPreview(); }
  async function downloadDelivery() {
    flushResolutionSync(); const button = $('downloadDelivery'); button.disabled = true;
    try {
      const data = structuredClone(documentData());
      const options = deliveryOptions();
      const result = await MeetingDelivery.buildPackage(data, options);
      download(result.blob, result.filename);
      toast('已下載六寶與附件資料包；下載動作本身不會寄出郵件。');
    } catch(error) { toast(error.message || '資料包產生失敗。',true); }
    finally { renderDeliveryPreview(); }
  }
  function renderResolutionBase() {
    $('resolutionList').innerHTML = state.resolutions.length ? state.resolutions.map((item, index) => '<div class="resolution-item" data-resolution-id="' + item.id + '"><div class="resolution-heading"><strong>決議 ' + String(index + 1).padStart(2, '0') + (item.origin === 'manual' ? ' · 手動輸入' : ' · 紀錄摘錄') + '</strong><label class="checkbox-label"><input type="checkbox" data-resolution-field="confirmed"' + (item.status !== 'pending' ? ' checked' : '') + '> 已核對決議內容</label><button class="icon-button" data-remove-resolution="' + item.id + '" aria-label="移除決議' + (index + 1) + '">×</button></div><label class="sr-only" for="resolution-' + index + '">決議內容</label><textarea id="resolution-' + index + '" data-resolution-field="text" rows="3" placeholder="輸入經會議確認的決議">' + esc(item.text) + '</textarea><div class="form-grid"><label class="field full">上次會議字號（選填）<input data-resolution-field="previousMeetingReference" maxlength="300" value="' + esc(item.previousMeetingReference || '') + '" placeholder="本決議承接的上次會議字號，例：SC-220001"></label><label class="field">承辦人／單位<input data-resolution-field="owner" value="' + esc(item.owner || '') + '" placeholder="待確認"></label><label class="field">完成期限<input data-resolution-field="dueDate" value="' + esc(item.dueDate || '') + '" placeholder="依會議議定填寫"></label><label class="field full">辦理狀態<select data-resolution-field="status">' + [['pending', '待確認'], ['confirmed', '已確認／尚未辦理'], ['in-progress', '辦理中'], ['completed', '已完成'], ['cancelled', '已取消']].map(([value, label]) => '<option value="' + value + '"' + (item.status === value ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label></div><p class="resolution-source">' + (item.sourceLine ? '來源：' + (item.sourceKind === 'transcript' ? '逐字稿' : '會議紀錄') + '第 ' + item.sourceLine + ' 行 · ' + esc(item.sourceText || '') : (item.origin === 'manual' ? '來源：手動補入，請自行核對會議原文。' : '來源待重新核對；請對照原逐字稿或會議紀錄。')) + '</p></div>').join('') : '<div class="empty-state">尚無決議。產生會議紀錄後會自動擷取，也可以手動新增。</div>';
  }
  function renderResolutions() {
    renderResolutionBase();
    for (const item of state.resolutions) {
      const root = $('resolutionList').querySelector('[data-resolution-id="' + item.id + '"]');
      const markup = '<div class="form-grid resolution-votes"><label class="field">同意人數<input type="number" min="0" step="1" data-resolution-field="voteFor" value="' + esc(item.voteFor ?? '') + '" placeholder="待確認"></label><label class="field">不同意人數<input type="number" min="0" step="1" data-resolution-field="voteAgainst" value="' + esc(item.voteAgainst ?? '') + '" placeholder="待確認"></label><label class="field full">決議結果（依實際議定選取）<select data-resolution-field="outcome">' + [['pending', '待確認'], ['adopted', '照案通過'], ['amended', '修正後通過'], ['rejected', '不予通過'], ['withdrawn', '撤案']].map(([value, label]) => '<option value="' + value + '"' + ((item.outcome || 'pending') === value ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label><label class="field full">修正內容<textarea data-resolution-field="amendment" rows="2" placeholder="修正後通過時請填寫；其他情形可留白">' + esc(item.amendment || '') + '</textarea></label></div>';
      root.querySelector('.resolution-source').insertAdjacentHTML('beforebegin', markup);
    }
    renderTemplateChecks();
  }
  function renderPreview() {
    $('documentTabs').innerHTML = MeetingDocuments.types.map((type, index) => '<button class="document-tab' + (documentType === type.id ? ' active' : '') + '" data-document="' + type.id + '" role="tab" aria-selected="' + (documentType === type.id) + '" aria-controls="documentPreview"><span>0' + (index + 1) + ' ／ ' + esc(type.stage) + '</span><strong>' + esc(type.label) + '</strong></button>').join('');
    $('documentTitle').textContent = MeetingDocuments.types.find(type => type.id === documentType).label + ' · A4 文件預覽';
    $('documentPreview').innerHTML = MeetingDocuments.render(documentType, documentData());
  }
  function renderAll() { renderSharedLinks(); renderRegulations(); renderCloudSources(true); syncPersonnelPicker(); renderFields(); renderRoster(); renderAttachments(); renderDeliveryContacts(); renderResolutions(); renderAgendaNotes(); renderRecordAI(); if (window.MeetingAIServices) MeetingAIServices.refresh(); if (stampEditor) stampEditor.setValue(state.stamps.filter(p=>!/^cosigner/.test(p.role))); if (view === 'preview') renderPreview(); }
  const viewCopy = { details: ['會議資料', '讓每一場會議，都有條有理。', '填好一次會議資料，串起會前準備、會中紀錄與會後決議。'], record: ['逐字稿與紀錄', '把會議的每個重點，留下來。', '上傳影音轉成逐字稿，核對紀錄，再確認每一項決議。'], preview: ['六寶預覽', '會議六寶，準備就緒。', '同一份會議資料，產生六份一致的文件。檢查完成後即可匯出。'] };
  function switchView(next) {
    if (!viewCopy[next]) return; flushResolutionSync(); view = next;
    document.querySelectorAll('.workspace-view').forEach(node => node.classList.toggle('active', node.id === 'view-' + next));
    document.querySelectorAll('[data-view]').forEach(node => node.classList.toggle('active', node.dataset.view === next));
    [$('breadcrumbView').textContent, $('viewTitle').textContent, $('viewDescription').textContent] = viewCopy[next];
    if (next === 'preview') { renderPreview(); renderDeliveryContacts(); checkNativeExport(); } if (next === 'record') renderAgendaNotes(); window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function download(content, name, type) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: type || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = name; link.style.display = 'none'; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  function allDocumentHTML() {
    return '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(state.meetingName || '會議六寶') + '</title><style>' + MeetingDocuments.styles + '\n.meeting-document{break-after:page;margin-bottom:24px!important}.meeting-document:last-child{break-after:auto}@media print{.meeting-document{margin-bottom:0!important}}</style></head><body class="document-page-body"><div class="document-toolbar"><span>會議六寶 · 列印時可另存為 PDF</span><button onclick="window.print()">列印全部／儲存 PDF</button></div>' + MeetingDocuments.types.map(type => MeetingDocuments.render(type.id, documentData())).join('') + '</body></html>';
  }
  async function printDocuments(all) {
    try {
      if(!window.MeetingPDFFonts)throw Error('PDF 字型工具尚未載入，請重新整理。');
      await MeetingPDFFonts.preparePrint();
      flushResolutionSync(); $('printRoot').innerHTML = (all ? MeetingDocuments.types : MeetingDocuments.types.filter(type => type.id === documentType)).map(type => MeetingDocuments.render(type.id, documentData())).join('');
      const oldTitle = document.title;try{document.title = filename(all ? '會議六寶' : MeetingDocuments.types.find(type => type.id === documentType).label); window.print();}finally{document.title = oldTitle;}
    }catch(error){toast(error.message,true);}
  }
  async function checkNativeExport() {
    const message = $('nativeExportStatus');
    if (location.protocol === 'file:') { message.textContent = '請使用線上網站網址開啟，才能讀取原公版並匯出 Word。'; return false; }
    const available = !!(window.MeetingNativeDocx && MeetingNativeDocx.available());
    message.textContent = available ? 'Word 使用中文標楷體、英數 Times New Roman；PDF 完成雲端版面轉換後，在此瀏覽器嵌入指定字型。歸檔保留兩種格式，郵件預設附 PDF 六寶與原名附件。' : 'Word 匯出工具未載入，請重新整理網頁後重試；也可先備份專案。';
    return available;
  }
  async function downloadNative(type) {
    flushResolutionSync();
    if (!(await checkNativeExport())) { toast($('nativeExportStatus').textContent, true); return; }
    const buttons = [$('downloadDocx'), $('downloadAllDocx')]; buttons.forEach(button => { button.disabled = true; });
    $('nativeExportStatus').textContent = type === 'all' ? '正在將資料與電子印章填入六份原始公版…' : '正在填入原始公版…';
    try {
      // Freeze the export values while the blank source templates are loading.
      const exportData = JSON.parse(JSON.stringify(documentData()));
      const label = type === 'all' ? '原公版六寶.zip' : MeetingDocuments.types.find(item => item.id === type).label + '.docx';
      const exportName = filename(label);
      const result = await MeetingNativeDocx.generate(type, exportData);
      if (!(result instanceof Blob) || !result.size) throw new Error('Word 文件未成功產生，請重新整理網頁後重試。');
      download(result, exportName); $('nativeExportStatus').textContent = '已匯出原公版 ' + (type === 'all' ? '六份 Word 文件。' : 'Word 文件。') + '請開啟核對內容及簽章位置。'; toast('原公版 Word 已匯出，電子印章已依勾選文件放入。');
    } catch (error) { $('nativeExportStatus').textContent = error.name === 'TimeoutError' ? '讀取原公版逾時，請確認網路後重試。' : error.message || 'Word 匯出失敗，請備份專案後重新整理網頁再試。'; toast($('nativeExportStatus').textContent, true); }
    finally { buttons.forEach(button => { button.disabled = false; }); }
  }
  function setProject(next) { if (dispatchJob) { toast('歸檔與寄送進行中，請確認結果後再建立或匯入其他會議。',true); return; } cancelPolish(true); cancelRecordAI(); stopCloudSources(); clearTimeout(syncTimer); syncTimer = null; state = next; verifiedDispatchKeys.clear(); $('aiRecordReviewed').checked = false; $('organizeStatus').textContent = '匯入逐字稿或完成錄音轉錄後，可自動整理紀錄與候選決議。'; renderAll(); saveSoon(); scheduleCloudSources(); }
  function askReplace(message) { if (dispatchJob) { toast('歸檔與寄送進行中，請確認結果後再建立或匯入其他會議。',true); return false; } return confirm(message + '\n目前草稿會被取代，建議先點「備份專案」保留。'); }
  function decisionKey(text) {
    let value = String(text).trim();
    for (let count = 0; count < 3; count++) {
      const extracted = MeetingCore.extractResolutions(value);
      if (extracted.length !== 1 || extracted[0].text === value) break;
      value = extracted[0].text;
    }
    return value.replace(/\s+/g, ' ').trim();
  }
  function trackedResolution(item) { return !!(item.status && item.status !== 'pending' || item.previousMeetingReference || item.owner || item.dueDate || String(item.voteFor ?? '') || String(item.voteAgainst ?? '') || item.outcome && item.outcome !== 'pending' || item.amendment); }
  function syncFromMinutes(notify) {
    clearTimeout(syncTimer); syncTimer = null;
    const mainText = state.minutesText.split(/\n附錄[：:]/)[0];
    const found = MeetingCore.extractResolutions(mainText);
    const existing = new Map(state.resolutions.filter(item => item.origin !== 'manual').map(item => [decisionKey(item.text), item]));
    const manual = state.resolutions.filter(item => item.origin === 'manual');
    const manualKeys = new Set(manual.map(item => decisionKey(item.text)));
    const foundKeys = new Set(found.map(item => decisionKey(item.text)));
    const retained = state.resolutions.filter(item => item.origin === 'manual' || (!foundKeys.has(decisionKey(item.text)) && trackedResolution(item))).map(item => {
      if (item.sourceKind !== 'transcript' || !item.sourceText) return item;
      const position = state.transcript.indexOf(item.sourceText), unique = position >= 0 && position === state.transcript.lastIndexOf(item.sourceText);
      return { ...item, sourceLine: unique ? state.transcript.slice(0, position).split(/\r\n|\r|\n/).length : '' };
    });
    state.resolutions = found.filter(item => !manualKeys.has(decisionKey(item.text))).map(item => {
      const previous = existing.get(decisionKey(item.text));
      const sourceText = previous && previous.sourceKind === 'transcript' ? previous.sourceText : '';
      const position = sourceText ? state.transcript.indexOf(sourceText) : -1;
      const uniqueSource = position >= 0 && position === state.transcript.lastIndexOf(sourceText);
      const source = uniqueSource ? { sourceLine: state.transcript.slice(0, position).split(/\r\n|\r|\n/).length, sourceText, sourceKind: 'transcript' } : { sourceKind: 'minutes' };
      return { id: uid(), previousMeetingReference: '', owner: '', dueDate: '', ...previous, ...item, ...source, status: previous?.status || 'pending', origin: 'auto' };
    }).concat(retained);
    renderResolutions(); renderRecordAI(); saveSoon(); if (notify) toast(found.length ? '已從目前會議紀錄擷取 ' + found.length + ' 項候選決議，請逐條核對。' : '未找到明確決議。可在紀錄中標註「決議：內容」，或手動新增。');
  }
  function flushResolutionSync() { if (syncTimer) syncFromMinutes(false); }
  function fieldChanged(node) {
    state[node.id] = node.value;
    if(node.id==='copyRecipients'&&window.MeetingForm){const copies=new Set(MeetingForm.names(node.value));for(const person of state.participants)person.copy=copies.has(person.name);renderRoster();renderDeliveryContacts();}
    invalidateCompletion();
    if (node.id.startsWith('mail')) { renderDeliveryPreview(); saveSoon(); return; }
    invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false;
    if (['meetingName', 'reference'].includes(node.id)) { state.procedureConfirmed = false; $('procedureConfirmed').checked = false; }
    if (node.id === 'outline') renderAgendaNotes();
    if (node.id === 'minutesText') { clearTimeout(syncTimer); syncTimer = setTimeout(() => syncFromMinutes(false), 1000); }
    if (recordJob && (state.transcript !== recordJob.transcript || recordContext() !== recordJob.context || state.minutesText !== recordJob.originalMinutes)) cancelRecordAI('資料已變更，已停止這次 AI 整理；請重新整理。');
    renderRecordAI(); renderSummary(); renderDeliveryPreview(); saveSoon();
  }
  async function readText(file, encoding) {
    const bytes = await file.arrayBuffer(); let text = new TextDecoder(encoding || 'utf-8').decode(bytes);
    if (!encoding && text.includes('\uFFFD')) { try { text = new TextDecoder('big5').decode(bytes); } catch (_) { /* utf-8 fallback */ } } return text;
  }
  function loadExcelLibrary() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (!loadingExcel) loadingExcel = new Promise((resolve, reject) => {
      const script = document.createElement('script'); const timer = setTimeout(() => { script.remove(); loadingExcel = null; reject(new Error('Excel 解析工具下載逾時，可先將名冊另存成 CSV。')); }, 30000);
      script.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js'; script.onload = () => { clearTimeout(timer); if (window.XLSX) resolve(window.XLSX); else { loadingExcel = null; reject(new Error('Excel 解析工具未能啟動，請改匯入 CSV。')); } }; script.onerror = () => { clearTimeout(timer); loadingExcel = null; script.remove(); reject(new Error('無法下載 Excel 解析工具，請確認網路，或改匯入 CSV。')); }; document.head.append(script);
    }); return loadingExcel;
  }
  async function importRoster(file) {
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('名冊檔案上限為 5 MB。');
      $('rosterStatus').textContent = '正在讀取名冊…';
      let ext = file.name.split('.').pop().toLowerCase(), text;
      if (ext === 'xlsx') { const XLSX = await loadExcelLibrary(); const book = XLSX.read(await file.arrayBuffer(), { type: 'array', sheetRows: 2002 }); text = XLSX.utils.sheet_to_csv(book.Sheets[book.SheetNames[0]]); ext = 'csv'; }
      else text = await readText(file);
      const parsed = MeetingCore.parseRoster(text, ext);
      if (parsed.errors.length) throw new Error(parsed.errors.join(' '));
      if (parsed.participants.length > 2000) throw new Error('單次名冊最多 2,000 人，請縮小名冊。');
      const people = new Map(state.participants.map(person => [[person.name, person.unit, person.category].join('\0'), person]));
      parsed.participants.forEach(person => people.set([person.name, person.unit, person.category].join('\0'), person));
      state.participants = [...people.values()].slice(0, 2000); if(window.MeetingForm)MeetingForm.upgrade(state); invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false; renderRoster(); renderSummary(); saveSoon();
      $('rosterStatus').textContent = '已讀取 ' + parsed.participants.length + ' 人 · ' + file.name; toast(parsed.warnings.length ? '名冊已匯入。' + parsed.warnings.slice(0, 3).join(' ') : '名冊已匯入並合併，重複人員已略過。', !!parsed.warnings.length);
    } catch (error) { $('rosterStatus').textContent = '匯入失敗'; toast(error.message, true); }
    finally { $('rosterFile').value = ''; }
  }
  async function addMaterials(files) {
    const result = MeetingMaterials.validateBatch(state.attachments, files);
    result.accepted.forEach(file => state.attachments.push({id:uid(),name:file.name,type:file.type,size:file.size,purpose:$('attachmentPurpose').value,selectedForMail:true,blob:file}));
    if(result.accepted.length) invalidateCompletion();
    renderAttachments(); saveSoon(); toast('已加入 '+result.accepted.length+' 份附件。'+result.rejected.slice(0,3).map(item=>item.message).join('；'),!!result.rejected.length); $('materialFiles').value='';
  }
  function blobBase64(blob) { return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = () => reject(new Error('附件無法讀取。')); reader.readAsDataURL(blob); }); }
  async function exportProject() {
    flushResolutionSync(); const button = $('exportProject'); button.disabled = true;
    try {
      const saved = snapshot(true); const missing = saved.attachments.some(item => !item.blob);
      for (const item of saved.attachments) { if (item.blob) item.base64 = await blobBase64(item.blob); delete item.blob; }
      const backup = new Blob([JSON.stringify(saved, null, 2)], { type: 'application/json' });
      if (backup.size > 160 * 1024 * 1024) throw new Error('專案超過 160 MB，請減少附件或縮小印章圖片後再備份。');
      download(backup, filename('專案備份.json')); toast(missing ? '已備份；有附件原檔遺失，只保留檔名，請重新加入。' : '專案已備份，包含會議資料、電子印章與附件；不含影音檔。', missing);
    } catch (error) { toast('備份失敗：' + error.message, true); } finally { button.disabled = false; }
  }
  async function importProject(file) {
    if (!file) return;
    try {
      if (file.size > 160 * 1024 * 1024) throw new Error('專案檔超過 160 MB 上限。');
      const next = sanitize(JSON.parse(await file.text()), false);
      for (const item of next.attachments) {
        if (item.base64) {
          if (item.base64.length > Math.ceil(MAX_ATTACHMENT / 3) * 4 + 4) throw new Error('附件編碼過大。');
          const binary = atob(item.base64); if (binary.length !== item.size) throw new Error('附件大小與備份資料不符。');
          item.blob = new Blob([Uint8Array.from(binary, character => character.charCodeAt(0))], { type: item.type });
        } delete item.base64;
      }
      if (!askReplace('匯入「' + (next.meetingName || '未命名會議') + '」？')) return;
      clearMedia(); setProject(next); toast('專案已匯入，可以接續編輯。');
    } catch (error) { toast('無法匯入專案：' + error.message, true); } finally { $('projectFile').value = ''; }
  }
  function clearMedia() { if (mediaURL) URL.revokeObjectURL(mediaURL); mediaFile = null; mediaURL = null; $('mediaFile').value = ''; $('mediaInfo').hidden = true; $('mediaPlayer').hidden = true; $('mediaPlayer').removeAttribute('src'); $('mediaPlayer').load(); $('startTranscription').disabled = true; }
  function selectMedia(file) {
    if (!file) return; clearMedia();
    if (!file.size) { toast('影音檔是空的，請重新選擇。', true); return; }
    mediaFile = file; mediaURL = URL.createObjectURL(file); $('mediaName').textContent = file.name; $('mediaSize').textContent = sizeText(file.size) + ' · 新轉錄會接續在現有逐字稿後方'; $('mediaInfo').hidden = false; $('mediaPlayer').src = mediaURL; $('mediaPlayer').hidden = false; $('startTranscription').disabled = false; $('speechStatus').textContent = MeetingSpeech.supported ? '檔案已就緒，點選「開始自動轉錄」。' : MeetingSpeech.supportReason; $('speechStatus').classList.toggle('error', !MeetingSpeech.supported);
  }
  async function startTranscription() {
    if (!mediaFile || speechController) return;
    const project = state;
    let completed = false;
    speechController = new AbortController();
    for (const id of ['startTranscription', 'removeMedia', 'loadExample', 'importProject', 'newProject', 'mediaFile', 'speechModel', 'speechLanguage']) $(id).disabled = true;
    $('cancelTranscription').hidden = false; $('speechProgress').hidden = false; $('speechProgress').removeAttribute('value'); $('speechStatus').classList.remove('error');
    try {
      const name = mediaFile.name;
      const result = await MeetingSpeech.transcribe(mediaFile, { model: $('speechModel').value, language: $('speechLanguage').value, signal: speechController.signal, onProgress: event => { $('speechStatus').textContent = event.message; if (Number.isFinite(event.progress)) $('speechProgress').value = event.progress; else $('speechProgress').removeAttribute('value'); } });
      const text = result.chunks.length ? result.chunks.map(chunk => '[' + Math.floor((chunk.timestamp[0] || 0) / 60).toString().padStart(2, '0') + ':' + Math.floor((chunk.timestamp[0] || 0) % 60).toString().padStart(2, '0') + '] ' + chunk.text).join('\n') : result.text;
      if (state !== project) return;
      state.transcript = (state.transcript ? state.transcript.trimEnd() + '\n\n' : '') + '【錄音：' + name + '；轉錄待校對】\n' + text; $('transcript').value = state.transcript; invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false;
      if (recordJob) cancelRecordAI('逐字稿已更新，已停止先前的 AI 整理。');
      renderRecordAI(); renderSummary(); saveSoon(); completed = true; toast('轉錄完成，原逐字稿已保留。');
    } catch (error) { $('speechStatus').textContent = error.message; $('speechStatus').classList.toggle('error', error.name !== 'AbortError'); if (error.name !== 'AbortError') toast(error.message, true); }
    finally { speechController = null; for (const id of ['startTranscription', 'removeMedia', 'loadExample', 'importProject', 'newProject', 'mediaFile', 'speechModel', 'speechLanguage']) $(id).disabled = false; $('cancelTranscription').hidden = true; $('speechProgress').hidden = true; }
    if (completed && state === project && state.autoOrganize) await startRecordAI(true);
  }
  async function importTranscript(file) {
    if (!file) return;
    const project = state;
    try {
      let text = await readText(file);
      if (/\.(srt|vtt)$/i.test(file.name)) text = text.replace(/^WEBVTT[^\n]*\n/g, '').replace(/^\d+\s*$/gm, '').replace(/^.*-->.*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
      if (state !== project) return;
      if (!text.trim()) throw new Error('這份逐字稿沒有可整理的文字。');
      state.transcript = (state.transcript ? state.transcript + '\n\n' : '') + text; $('transcript').value = state.transcript;
      if (recordJob) cancelRecordAI('逐字稿已更新，已停止先前的 AI 整理。');
      invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false; renderRecordAI(); renderSummary(); saveSoon(); toast('逐字稿已匯入並接續於原文後方。');
      if (state.autoOrganize) await startRecordAI(true);
    } catch (error) { if (state === project) toast(error.message, true); }
  }
  function loadExample() {
    if (!askReplace('載入一份虛構的會議範例？')) return;
    clearMedia(); const next = blank(); next.sharedLinks=sanitizeSharedLinks(state.sharedLinks);next.cloudSources=sanitizeCloudSources(state.cloudSources);next.personnelDirectory=MeetingPersonnel.normalizeDirectory(state.personnelDirectory); Object.assign(next, { meetingName: '115 年 10 月第一次學權工作會議（範例）', calendar: 'auto', date: '115/10/15', time: '下午 2:30', location: '學生活動中心三樓會議室', chair: '陳主席（範例）', convener: '林召集人（範例）', recorder: '王紀錄（範例）', reference: 'DEMO-1151015', reason: '討論校園自習空間與學生意見蒐集安排。', attendees: '陳主席\n林召集人\n王紀錄', observers: '總務組代表', copyRecipients: '學生會秘書處', outline: '一、主席致詞\n二、自習空間使用情形報告\n三、提案討論\n四、臨時動議\n五、散會', subject: '自習空間延長開放之意見調查案', explanation: '近期收到同學反映期中考週座位不足，擬先調查使用需求，再評估後續安排。', discussion: '調查開放時段、預計使用人數與管理方式，彙整後送下次會議討論。', proposalAuthor: '學權工作小組（範例）', transcript: '【以下為虛構示範文字，非實際錄音】\n主席：今天先確認自習空間的需求調查方向。\n林召集人：建議先蒐集同學對開放時段的意見。\n主席：決議：由學權工作小組設計需求問卷，於下次會議提出調查結果。\n紀錄：承辦人與期限請於正式會議確認。' }); setProject(next); toast('已載入虛構範例，可體驗產生紀錄與六寶預覽。');
  }
  function bindEvents() {
    for (const field of ['chair', 'convener', 'recorder', 'headerTitle', 'location', 'proposalAuthor', 'proposalUnit']) $(field + 'Choice').addEventListener('change', () => choiceChanged(field));
    $('addSharedLink').addEventListener('click', addSharedLink);
    $('copySiteUrl').addEventListener('click', async () => { try { await copyText($('sharedSiteUrl').value); toast('已複製工具網址。'); } catch (error) { toast(error.message, true); } });
    $('sharedLinksList').addEventListener('click', event => {
      const mail = event.target.closest('[data-mail-shared-link]'); if (mail) { insertSharedLink(mail.dataset.mailSharedLink); return; }
      const remove = event.target.closest('[data-remove-shared-link]'); if (remove) { state.sharedLinks = state.sharedLinks.filter(item => item.id !== remove.dataset.removeSharedLink); renderSharedLinks(); saveSoon(); }
    });
    document.querySelectorAll('[data-ai-section]').forEach(button => button.addEventListener('click', () => openPolishDialog(button.dataset.aiSection)));
    $('autoOrganize').addEventListener('change', event => { state.autoOrganize = event.target.checked; saveSoon(); });
    $('organizeMinutes').addEventListener('click', () => startRecordAI(false));
    $('cancelOrganize').addEventListener('click', () => cancelRecordAI('已停止 AI 整理，原逐字稿與現有紀錄保留。'));
    $('aiRecordReviewed').addEventListener('change', renderRecordAI);
    $('aiRecordText').addEventListener('input', () => { if (state.aiRecordDraft && !recordJob) { state.aiRecordDraft.minutesText = $('aiRecordText').value; $('aiRecordReviewed').checked = false; renderRecordAI(); saveSoon(); } });
    $('applyAIRecord').addEventListener('click', applyRecordAI);
    $('viewAIRecord').addEventListener('click', showRecordDraft);
    $('recheckAIRecord').addEventListener('click', rebaseRecordAI);
    $('aiTarget').addEventListener('change', preparePolishTarget); $('aiStart').addEventListener('click', startPolish); $('aiApply').addEventListener('click', applyPolish);
    $('aiReviewed').addEventListener('change', refreshPolishApply);
    $('aiSuggestion').addEventListener('input', () => { $('aiReviewed').checked = false; refreshPolishApply(); });
    $('aiOriginal').addEventListener('input', () => { if (aiDraft && !aiDraft.busy) { aiDraft.result = null; $('aiReviewed').checked = false; refreshPolishApply(); } });
    $('aiUseRegulations').addEventListener('change', () => { if (aiDraft) { aiDraft.result = null; $('aiReviewed').checked = false; refreshPolishApply(); } });
    $('aiClose').addEventListener('click', () => cancelPolish(true)); $('aiDialog').addEventListener('cancel', () => cancelPolish(false));
    $('aiCancelGeneration').addEventListener('click', () => { if (aiDraft && aiDraft.controller) aiDraft.controller.abort(); });
    for (const kind of ['personnel', 'numbers']) {
      cloudNode(kind, 'Save').addEventListener('click', () => connectCloudSource(kind, true));
      cloudNode(kind, 'Refresh').addEventListener('click', () => connectCloudSource(kind, true));
      cloudNode(kind, 'Disconnect').addEventListener('click', () => disconnectCloudSource(kind));
      cloudNode(kind, 'Auto').addEventListener('change', () => { if (cloudNode(kind, 'Url').value.trim()) return connectCloudSource(kind, false); cloudNode(kind, 'Auto').checked = false; });
    }
    $('cloudNumberChoice').addEventListener('change', renderCloudNumberHint);
    $('cloudNumberApply').addEventListener('click', applyCloudNumber);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) autoRefreshCloudSources(false); });
    document.querySelectorAll('.upload-zone, label[for="transcriptFile"], label[for="personnelFile"]').forEach(zone => { zone.tabIndex = 0; zone.setAttribute('role', 'button'); zone.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); const input = zone.querySelector('input[type="file"]') || $(zone.getAttribute('for')); if (input && !input.disabled) input.click(); } }); });
    document.querySelectorAll('[data-field]').forEach(node => node.addEventListener('input', () => fieldChanged(node)));
    $('templateGuideContent').innerHTML = MeetingTemplateRules.guidance.map(item => '<section class="guide-section"><h3>' + esc(item.label) + '</h3><ul>' + item.items.map(line => '<li>' + esc(line) + '</li>').join('') + '</ul><button class="text-button" data-source-reference="' + item.id + '">查看這份原始公版 →</button></section>').join('');
    $('templateGuideButton').addEventListener('click', () => $('templateGuideDialog').showModal()); $('closeTemplateGuide').addEventListener('click', () => $('templateGuideDialog').close()); $('closeReference').addEventListener('click', () => $('referenceDialog').close());
    $('templateGuideContent').addEventListener('click', event => { const button = event.target.closest('[data-source-reference]'); if (button) { $('templateGuideDialog').close(); openReference(button.dataset.sourceReference); } });
    $('viewReference').addEventListener('click', () => openReference(documentType));
    $('templateCheckList').addEventListener('click', event => { const button = event.target.closest('[data-check-field]'); if (!button) return; const target = $(({ stamps: 'stampCard' })[button.dataset.checkField] || button.dataset.checkField); if (!target) return; const section = target.closest('.workspace-view'); if (section) switchView(section.id.replace('view-', '')); target.scrollIntoView({ behavior: 'smooth', block: 'center' }); (target.matches('input,textarea,select') ? target : target.querySelector('input,textarea,select,button'))?.focus({ preventScroll: true }); });
    $('applyPriority').addEventListener('click', () => { const suggestion = MeetingTemplateRules.suggestPriority(state); if (suggestion) { state.priority = suggestion.value; invalidateCompletion(); $('priority').value = suggestion.value; renderTemplateChecks(); saveSoon(); } });
    for (const id of ['procedureConfirmed', 'nextMeetingConfirmed']) $(id).addEventListener('change', event => { state[id] = event.target.checked; invalidateCompletion(); renderTemplateChecks(); saveSoon(); });
    $('firstProposal').addEventListener('click', () => { state.previousCode = '無'; invalidateCompletion(); $('previousCode').value = '無'; renderTemplateChecks(); saveSoon(); });
    $('agendaNoteList').addEventListener('input', event => { const id = event.target.dataset.agendaNote; const item = state.agendaNotes.find(entry => entry.id === id); if (item) { item.body = event.target.value; invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false; saveSoon(); } });
    document.addEventListener('click', event => { const button = event.target.closest('[data-view]'); if (button) switchView(button.dataset.view); });
    $('loadExample').addEventListener('click', loadExample); $('exportProject').addEventListener('click', exportProject); $('importProject').addEventListener('click', () => $('projectFile').click()); $('projectFile').addEventListener('change', event => importProject(event.target.files[0]));
    $('newProject').addEventListener('click', () => { if (askReplace('建立空白會議？')) { clearMedia(); const next=blank();next.sharedLinks=sanitizeSharedLinks(state.sharedLinks);next.cloudSources=sanitizeCloudSources(state.cloudSources);next.personnelDirectory=MeetingPersonnel.normalizeDirectory(state.personnelDirectory);setProject(next);switchView('details'); toast('已建立空白會議。'); } });
    $('helpButton').addEventListener('click', () => $('helpDialog').showModal()); for (const id of ['closeHelp', 'closeHelpBottom']) $(id).addEventListener('click', () => $('helpDialog').close());
    $('personnelFile').addEventListener('change',event=>importPersonnel(event.target.files[0]));
    $('rosterFile').addEventListener('change', event => importRoster(event.target.files[0])); $('rosterTemplate').addEventListener('click', () => download('\uFEFF姓名,職稱,單位,出席類別,班級,學號,電子郵件\r\n陳小明,主席,學生議會,出席,範例班級,,\r\n王小華,代表,總務組,列席,,,\r\n李小安,秘書,秘書處,副本,,,\r\n', '與會人員名冊範例.csv', 'text/csv;charset=utf-8'));
    $('rosterRows').addEventListener('change', event => { if(event.target.dataset.rosterCopy!==undefined){const person=state.participants[Number(event.target.dataset.rosterCopy)];if(person&&formControls)formControls.copyChanged(person.name,event.target.checked);return;} const index = event.target.dataset.rosterIndex; if (index !== undefined && state.participants[index]) { state.participants[index].category = event.target.value; const selected=state.personnelSelection.find(item=>item.directoryId===state.participants[index].directoryId);if(selected)selected.category=event.target.value;syncPersonnelPicker(); invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false; renderRoster(); renderSummary(); saveSoon(); } });
    $('rosterRows').addEventListener('click', event => { const button = event.target.closest('[data-remove-person]'); if (button) { const removed=state.participants[Number(button.dataset.removePerson)];state.personnelSelection=state.personnelSelection.filter(item=>{const person=state.personnelDirectory.find(record=>record.id===item.directoryId);return item.directoryId!==removed.directoryId&&!(person&&person.name===removed.name&&item.category===removed.category);});state.participants.splice(Number(button.dataset.removePerson),1);syncPersonnelPicker(); invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false; renderRoster(); renderSummary(); saveSoon(); } });
    $('rosterRows').addEventListener('change',event=>{const index=event.target.dataset.rosterCustom;if(index===undefined||!state.participants[index])return;const person=state.participants[index];person.customCategory=event.target.value.trim().slice(0,100);const selected=state.personnelSelection.find(item=>item.directoryId===person.directoryId);if(selected)selected.customCategory=person.customCategory;syncPersonnelPicker();invalidateCompletion();renderDeliveryContacts();saveSoon();});
    $('materialFiles').addEventListener('change', event => addMaterials([...event.target.files]));
    const dropZone = $('materialDropZone');
    for(const eventName of ['dragenter','dragover']) dropZone.addEventListener(eventName,event=>{event.preventDefault();dropZone.classList.add('drag-over');});
    for(const eventName of ['dragleave','drop']) dropZone.addEventListener(eventName,event=>{event.preventDefault();dropZone.classList.remove('drag-over');});
    $('downloadMaterials').addEventListener('click',async()=>{const button=$('downloadMaterials');button.disabled=true;try{download(await MeetingMaterials.createZip(state.attachments),filename('會議附件.zip'));}catch(error){toast(error.message,true);}finally{renderAttachments();}});
    $('attachmentList').addEventListener('change',event=>{const id=event.target.dataset.materialSelect||event.target.dataset.materialPurpose;const item=state.attachments.find(file=>file.id===id);if(!item)return;if(event.target.dataset.materialSelect)item.selectedForMail=event.target.checked;if(event.target.dataset.materialPurpose)item.purpose=event.target.value;invalidateCompletion();renderAttachments();saveSoon();});
    $('deliveryContacts').addEventListener('change',event=>{const index=event.target.dataset.deliveryContact;if(index===undefined)return;const person=allParticipants()[Number(index)];if(!person)return;const email=event.target.value.trim();const contact={name:person.name,unit:person.unit||'',category:person.category,email,directoryId:person.directoryId||''};const old=state.deliveryContacts.findIndex(item=>(contact.directoryId&&item.directoryId===contact.directoryId)||(item.name===contact.name&&item.unit===contact.unit&&item.category===contact.category));if(old<0)state.deliveryContacts.push(contact);else state.deliveryContacts[old]=contact;event.target.classList.toggle('invalid',!!email&&!MeetingDelivery.normalizeEmail(email));invalidateCompletion();renderDeliveryPreview();saveSoon();});
    $('meetingCompleted').addEventListener('change',async event=>{const wasCompleted=state.meetingCompleted;state.meetingCompleted=event.target.checked;renderDeliveryPreview();saveSoon();if(state.meetingCompleted&&!wasCompleted)await startCloudDispatch();else if(dispatchJob)toast('取消勾選不會取消已開始的歸檔或寄送，請等待並查詢結果。',true);});
    $('downloadDelivery').addEventListener('click',downloadDelivery);
    $('sendMeeting').addEventListener('click',()=>{if(state.cloudDispatch&&state.cloudDispatch.safeToRetry)return startCloudDispatch(state.cloudDispatch.fingerprint);});
    $('checkDispatchStatus').addEventListener('click',()=>checkDispatchStatus(true));
    $('refreshDeliveryConnection').addEventListener('click',()=>refreshDeliveryConnection({force:true}));
    $('checkGoogleConnection').addEventListener('click',checkGoogleConnection);

    $('attachmentList').addEventListener('click', async event => {
      const button = event.target.closest('button'); if (!button) return;
      const id = button.dataset.removeFile || button.dataset.downloadFile || button.dataset.applyFile || button.dataset.previewFile; const file = state.attachments.find(item => item.id === id); if (!file) return;
      if (button.dataset.removeFile) { invalidateCompletion(); state.attachments = state.attachments.filter(item => item.id !== id); renderAttachments(); saveSoon(); return; }
      if (!file.blob) { toast('此附件原檔未保留，請重新加入。', true); return; }
      if (button.dataset.previewFile) { try { await MeetingMaterials.preview(file); } catch(error) { toast(error.message,true); } return; }
      if (button.dataset.downloadFile) download(file.blob, file.name);
      if (button.dataset.applyFile) {
        try { if (file.blob.size > 1024 * 1024) throw new Error('帶入文字上限為 1 MB，請先整理檔案。'); const key = ({ 主旨: 'subject', 說明: 'explanation', 討論資料: 'discussion' })[file.purpose]; if (key) { state[key] = (state[key] ? state[key] + '\n' : '') + await readText(file.blob); $(key).value = state[key]; saveSoon(); toast('已將附件文字帶入「' + file.purpose + '」。'); } } catch (error) { toast(error.message, true); }
      }
    });
    $('mediaFile').addEventListener('change', event => selectMedia(event.target.files[0])); $('removeMedia').addEventListener('click', clearMedia); $('startTranscription').addEventListener('click', startTranscription); $('cancelTranscription').addEventListener('click', () => speechController?.abort());
    $('transcriptFile').addEventListener('change', async event => { const file = event.target.files[0]; event.target.value = ''; await importTranscript(file); });
    $('exportTranscript').addEventListener('click', () => state.transcript.trim() ? download('\uFEFF' + state.transcript, filename('逐字稿.txt')) : toast('請先匯入或產生逐字稿。', true));
    $('generateMinutes').addEventListener('click', () => {
      if (!state.transcript.trim() && !alignAgendaNotes().some(item => item.body.trim())) { toast('請先轉錄／匯入逐字稿，或填寫各議程的結論。', true); $('agendaNoteList').scrollIntoView({ behavior: 'smooth' }); return; }
      if (state.minutesText.trim() && !confirm('重新產生會取代目前的紀錄草稿，確定繼續？')) return;
      const parsed = MeetingCore.parseMeetingDateTime(state.date, state.time, state.calendar); const data = { ...state, participants: allParticipants(), dateDisplay: parsed.valid ? parsed.displayRoc + '（西元 ' + parsed.displayGregorian + '）' : '' };
      state.minutesText = MeetingCore.generateTemplateMinutes(data, state.transcript); $('minutesText').value = state.minutesText; invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false; syncFromMinutes(false); renderTemplateChecks(); saveSoon(); toast('已依公版產生條列紀錄與候選決議，逐字稿保留於原欄位。');
    });
    $('syncResolutions').addEventListener('click', () => syncFromMinutes(true)); $('exportMinutes').addEventListener('click', () => state.minutesText.trim() ? download('\uFEFF' + (state.minutesReviewed ? '【使用者已校對】\n' : '【待人工核對】\n') + state.minutesText, filename('會議紀錄.txt')) : toast('請先產生或輸入會議紀錄。', true));
    $('minutesReviewed').addEventListener('change', event => { state.minutesReviewed = event.target.checked; invalidateCompletion(); saveSoon(); });
    $('addResolution').addEventListener('click', () => { flushResolutionSync(); invalidateCompletion(); state.resolutions.push({ id: uid(), text: '', previousMeetingReference: '', owner: '', dueDate: '', status: 'pending', origin: 'manual', sourceKind: 'minutes' }); renderResolutions(); saveSoon(); });
    $('resolutionList').addEventListener('input', event => {
      const node = event.target, field = node.dataset.resolutionField, parent = node.closest('[data-resolution-id]'); if (!field || !parent) return; const item = state.resolutions.find(item => item.id === parent.dataset.resolutionId); if (!item) return;
      invalidateCompletion();
      if (field === 'confirmed') { item.status = node.checked ? 'confirmed' : 'pending'; parent.querySelector('[data-resolution-field="status"]').value = item.status; }
      else { item[field] = field === 'previousMeetingReference' ? node.value.slice(0, 300) : node.value; if (['text', 'previousMeetingReference', 'voteFor', 'voteAgainst', 'outcome', 'amendment'].includes(field)) { if (field === 'text') item.origin = 'manual'; item.status = 'pending'; parent.querySelector('[data-resolution-field="confirmed"]').checked = false; parent.querySelector('[data-resolution-field="status"]').value = 'pending'; invalidateCompletion(); state.minutesReviewed = false; $('minutesReviewed').checked = false; } if (field === 'status') parent.querySelector('[data-resolution-field="confirmed"]').checked = node.value !== 'pending'; }
      renderRecordAI(); renderTemplateChecks(); saveSoon();
    });
    $('resolutionList').addEventListener('click', event => { const button = event.target.closest('[data-remove-resolution]'); if (button) { invalidateCompletion(); state.resolutions = state.resolutions.filter(item => item.id !== button.dataset.removeResolution); renderResolutions(); saveSoon(); } });
    $('documentTabs').addEventListener('click', event => { const button = event.target.closest('[data-document]'); if (button) { documentType = button.dataset.document; renderPreview(); } });
    $('downloadDocument').addEventListener('click', () => download(MeetingDocuments.renderDocumentPage(documentType, documentData()), filename(MeetingDocuments.types.find(type => type.id === documentType).label + '.html'), 'text/html;charset=utf-8'));
    $('downloadAll').addEventListener('click', () => { flushResolutionSync(); download(allDocumentHTML(), filename('會議六寶.html'), 'text/html;charset=utf-8'); }); $('printAll').addEventListener('click', () => printDocuments(true)); $('printDocument').addEventListener('click', () => printDocuments(false));
    $('downloadDocx').addEventListener('click', () => downloadNative(documentType)); $('downloadAllDocx').addEventListener('click', () => downloadNative('all'));
    for (const [input, handler] of [['rosterFile', files => importRoster(files[0])], ['materialFiles', files => addMaterials(files)], ['mediaFile', files => selectMedia(files[0])]]) { const zone = $(input).closest('.upload-zone'); zone.addEventListener('dragover', event => { event.preventDefault(); zone.classList.add('drag-over'); }); zone.addEventListener('dragleave', () => zone.classList.remove('drag-over')); zone.addEventListener('drop', event => { event.preventDefault(); zone.classList.remove('drag-over'); if (input === 'mediaFile' && speechController) return; handler([...event.dataTransfer.files]); }); }
    window.addEventListener('pagehide', () => { stopCloudSources(); if (ready) { flushResolutionSync(); persist(); } });
    window.addEventListener('pageshow', () => { if (ready) autoRefreshCloudSources(false); });
    window.addEventListener('focus', () => { if (ready) refreshDeliveryConnection(); });
  }
  function workspaceBridge() {
    const busy=()=>!!(dispatchJob||recordJob||speechController||aiDraft?.busy);
    return {getData:()=>snapshot(true),getDocumentData:documentData,approvalData(){flushResolutionSync();return cloneDeliveryData(documentData());},getConnection:()=>({...deliveryConnection}),connection:()=>refreshDeliveryConnection({force:true}),busy,notify:toast,download,docx:()=>MeetingNativeDocx.generate('all',documentData()),
      async schedule(scheduledAt,requestId){
        if(busy())throw Error('請先完成目前的工作，再建立排程。');
        flushResolutionSync();
        const data=cloneDeliveryData(documentData()),options={...cloneDeliveryData(deliveryOptions()),completed:true};
        const plan=MeetingDelivery.createPlan(data,options);if(!plan.canPrepare)throw Error(plan.errors.join(' '));
        const job={stage:'正在產生排程使用的六寶、PDF 與附件…'};dispatchJob=job;renderDeliveryPreview();
        try{
          await refreshDeliveryConnection({force:true,lookup:false});if(!deliveryConnection.canSend)throw Error('請先由承辦人連接指定 Google 帳號，再建立排程。');
          let packaged=await MeetingDelivery.buildPackage(data,options);
          if(!window.MeetingPDFFonts)throw Error('請先設定 PDF 指定字型。');
          packaged=await MeetingPDFFonts.prepareDispatch(packaged,{onProgress:progress=>{job.stage=progress.message;renderDeliveryPreview();}});
          job.stage='正在保存待寄資料；目前不會寄出。';renderDeliveryPreview();
          return await MeetingScheduledDelivery.enqueue(packaged,scheduledAt,requestId);
        }finally{dispatchJob=null;renderDeliveryPreview();}
      },
      importPeople:async file=>{const result=await importPersonnel(file);if(!result)throw Error('人事資料同步未完成，請查看匯入訊息。');return result;},
      getReferences:()=>state.referenceAgendas||[],setReferences(items){if(busy())throw Error('請先完成目前工作，再修改參考議程。');state.referenceAgendas=items.map(item=>({...item}));invalidateCompletion();renderRecordAI();saveSoon();},
      acceptDraft(result){if(busy())throw Error('請先完成目前工作。');flushResolutionSync();const draft=sanitizeRecordDraft({...result,sourceTranscript:state.transcript,context:recordContext(),originalMinutes:state.minutesText,resolutionSignature:recordResolutionSignature()});if(!draft||!draft.minutesText.trim())throw Error('整理結果或決議來源無法驗證，原文已保留。');state.aiRecordDraft=draft;$('aiRecordReviewed').checked=false;renderRecordAI();saveSoon();switchView('record');showRecordDraft();},
      reset(){if(busy())throw Error('請先完成或停止正在進行的工作，再清除目前會議。');const previous=snapshot(true),next=blank();next.sharedLinks=sanitizeSharedLinks(state.sharedLinks);next.cloudSources=sanitizeCloudSources(state.cloudSources);next.personnelDirectory=MeetingPersonnel.normalizeDirectory(state.personnelDirectory);next.deliveryContacts=state.deliveryContacts.map(item=>({...item}));next.dispatchHistory=sanitizeDispatchHistory(state.dispatchHistory);clearMedia();setProject(next);switchView('details');return previous;},
      restore(previous){if(busy())throw Error('工作仍在進行，請稍後還原。');setProject(sanitize(previous,true));},
      registered(result){if(busy())throw Error('工作仍在進行，字號已登記，請稍後重新取得以帶入。');state.reference=result.reference;state.issueNumber=result.issueNumber||(window.MeetingForm?MeetingForm.automaticIssueNumber(result.reference):result.reference);if(result.spreadsheetUrl){state.cloudSources.numbers.url=result.spreadsheetUrl;state.cloudSources.numbers.loadedUrl='';}invalidateCompletion();state.procedureConfirmed=false;renderAll();saveSoon();},
      applyFields(patch){if(busy())throw Error('請先完成目前的工作。');for(const [key,value]of Object.entries(patch||{}))if(fields.includes(key)&&typeof value==='string')state[key]=value;invalidateCompletion();state.minutesReviewed=false;renderAll();saveSoon();}
    };
  }
  async function init() {
    const style = document.createElement('style'); style.textContent = MeetingDocuments.styles; document.head.append(style);
    $('app').inert = true; await openStorage(); if(window.MeetingForm)MeetingForm.upgrade(state);
    stampEditor = MeetingStamps.mount($('stampEditor'), { initial: state.stamps.filter(p=>!/^cosigner/.test(p.role)), onChange: next => { state.stamps = next; invalidateCompletion(); renderTemplateChecks(); saveSoon(); if (view === 'preview') renderPreview(); }, onError: message => toast(typeof message === 'string' ? message : message.message, true) });
    personnelPicker=MeetingPersonnel.mount($('personnelPicker'),{directory:state.personnelDirectory,selected:state.personnelSelection,onChange:personnelChanged,onError:error=>toast(error.message||String(error),true)});
    if(window.MeetingForm)formControls=MeetingForm.mount({getState:()=>state,getParticipants:allParticipants,getDirectory:()=>state.personnelDirectory,onChange:fieldChanged,onAutofill:()=>{invalidateCompletion();state.minutesReviewed=false;$('minutesReviewed').checked=false;},onRosterChange:()=>{renderRoster();renderDeliveryContacts();}});
    renderAll(); bindEvents(); ready = true; $('app').inert = false;
    if(window.MeetingWorkspace)MeetingWorkspace.mount(workspaceBridge());
    if(window.MeetingScheduledDelivery)MeetingScheduledDelivery.mount(workspaceBridge());
    if(window.MeetingCouncilRecords)MeetingCouncilRecords.mount(workspaceBridge());
    if(window.MeetingCouncilBridge)MeetingCouncilBridge.mount(workspaceBridge());
    if(window.MeetingPDFFonts)MeetingPDFFonts.mount(workspaceBridge());
    if(window.MeetingAIServices)MeetingAIServices.mount(workspaceBridge());
    autoRefreshCloudSources(true);
    const authMessage=googleReturnMessage(); if(authMessage)toast(authMessage,/[?&]google=error(?:&|$)/.test(String(window.location.search||'')));
    await refreshDeliveryConnection({force:true});
    if(window.MeetingWorkspace)MeetingWorkspace.refreshHistory();
    if (state.attachments.some(item => !item.blob)) toast('部分附件只剩檔名，請重新加入原檔或匯入完整備份。', true);
  }
  init().catch(error => { $('app').inert = false; toast('啟動失敗，請重新開啟網頁。' + error.message, true); });
})();
