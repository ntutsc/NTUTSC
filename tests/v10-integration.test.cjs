const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

class Element {
  constructor(id = '') { this.id = id; this.value = ''; this.textContent = ''; this.innerHTML = ''; this.checked = false; this.disabled = false; this.hidden = false; this.readOnly = false; this.open = false; this.style = {}; this.dataset = {}; this.listeners = new Map(); this.classes = new Set(); this.classList = { add: name => this.classes.add(name), remove: name => this.classes.delete(name), toggle: (name, flag) => flag ? this.classes.add(name) : this.classes.delete(name) }; }
  addEventListener(type, handler) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(handler); }
  removeEventListener(type, handler) { this.listeners.set(type, (this.listeners.get(type) || []).filter(item => item !== handler)); }
  async emit(type, event = {}) { event.target ||= this; event.preventDefault ||= () => {}; await Promise.all((this.listeners.get(type) || []).map(handler => handler(event))); }
  setAttribute(name, value) { this[name] = value; } getAttribute(name) { return this[name]; } removeAttribute(name) { delete this[name]; }
  append(...nodes) { this.appended=(this.appended||[]).concat(nodes); } remove() {} focus() { this.focused = (this.focused || 0) + 1; } load() {} click() {} scrollIntoView() { this.scrolled = (this.scrolled || 0) + 1; } showModal() { this.open = true; } close() { this.open = false; } replaceChildren() {}
  insertAdjacentHTML(_position, markup) { this.innerHTML += markup; }
  closest(selector) { if (selector === '.upload-zone') return this.zone; return this.parent || null; }
  querySelector(selector) { if (selector === 'input[type="file"]') return this.input || null; this.children ||= new Map(); if (!this.children.has(selector)) this.children.set(selector, new Element()); return this.children.get(selector); }
  contains() { return true; }
}

async function started(saved, options = {}) {
  const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match => [match[1], new Element(match[1])]));
  const fields = [...html.matchAll(/\bid="([^"]+)"\s+data-field\b/g)].map(match => match[1]);
  const zones = ['rosterFile', 'materialFiles', 'mediaFile'].map(id => { const zone = id === 'materialFiles' ? nodes.get('materialDropZone') : new Element('zone-' + id); zone.input = nodes.get(id); zone.input.zone = zone; return zone; });
  nodes.get('attachmentPurpose').value = '討論資料'; nodes.get('aiUseRegulations').checked = true;
  const document = new Element('document'); document.body = new Element('body'); document.head = new Element('head'); document.title = '會議室';
  document.getElementById = id => nodes.get(id); document.createElement = () => new Element();
  document.querySelectorAll = selector => selector === '[data-field]' ? fields.map(id => nodes.get(id)) : selector.startsWith('.upload-zone') ? zones : [];
  const calls = { network: 0, package: 0, storage: [], timers: [], ai: [], organize: [], clipboard: [], deliveryStatus: 0, diagnostics: 0, deliveryLookup: [], dispatch: [], packageInputs: [], windowEvents: new Map() };
  const context = { document, Blob, File, Uint8Array, TextDecoder, TextEncoder, URL, Date, Math, JSON, Map, Set, Array, Number, Object, String, Promise, RegExp, Error, crypto: require('node:crypto').webcrypto,
    location: { protocol: 'https:', search: options.search || '' }, navigator: { clipboard: { writeText: async value => { calls.clipboard.push(value); } } }, AbortController, confirm: () => true, atob: value => Buffer.from(value, 'base64').toString('binary'), setTimeout: (fn, delay) => { calls.timers.push({fn,delay}); return calls.timers.length; }, clearTimeout: () => {}, addEventListener: (type, handler) => calls.windowEvents.set(type, handler), scrollTo: () => {},
    localStorage: { getItem: () => saved ? JSON.stringify(saved) : null, setItem: (_key, value) => calls.storage.push(value) },
    MeetingFormChoices: require('../form-choices.js'), MeetingRegulations: require('../regulations-data.js'), MeetingAI: { supported: () => true, organize: async (input, controls) => { calls.organize.push(input); if (!options.organize) throw new Error('No organization fixture'); return options.organize(input, controls); }, polish: async (input, controls) => { calls.ai.push(input); return options.polish ? options.polish(input, controls) : {text: '已潤飾：' + input.text, truncated: false}; } }, MeetingPersonnel: require('../personnel.js'), MeetingPersonnelImport: require('../personnel-import.js'), MeetingCore: require('../core.js'), MeetingMaterials: require('../materials.js'),
    MeetingCloudSources: { ...require('../cloud-sources.js'), ...options.cloud },
    MeetingDocuments: { styles: '', types: [{ id: 'notice', label: '會議通知', stage: '會前' }], render: () => '<p>preview</p>' }, MeetingTemplateRules: require('../template-rules.js'), MeetingTemplateReferences: {},
    MeetingSpeech: { supported: true, transcribe: options.transcribe }, MeetingNativeDocx: { available: () => true },
    MeetingPDFFonts: { mount(){}, prepareDispatch:async packaged=>options.preparePdfs?options.preparePdfs(packaged):packaged },
    MeetingDelivery: { ...require('../delivery.js'), buildPackage: async (data, settings) => { calls.package++; calls.packageInputs.push({data,settings}); if(options.buildPackage)return options.buildPackage(data,settings); throw new Error('Automatic dispatch is not part of initialization'); } },
    MeetingStamps: { ...require('../stamps.js'), mount: () => ({ setValue: () => {} }) }, fetch: () => { calls.network++; throw new Error('Private personnel data must remain in the browser'); }
  };
  if(options.cloudDelivery) context.MeetingCloudDelivery = { ...require('../cloud-delivery.js'), status: async()=>{calls.deliveryStatus++;return options.cloudDelivery.status ? options.cloudDelivery.status() : {configured:true,signedIn:true,connected:true,account:'ntut_sc@mail.ntut.edu.tw',canSend:true};}, diagnostics:async()=>{calls.diagnostics++;return require('../cloud-delivery.js').diagnosticsResult(options.cloudDelivery.diagnostics ? await options.cloudDelivery.diagnostics() : {ok:true,endpoints:['TOKEN','PROFILE','DRIVE','GMAIL'].map(endpoint=>({endpoint,reachable:true,httpStatus:401,category:'http_response'}))},200);}, lookup:async key=>{calls.deliveryLookup.push(key);return options.cloudDelivery.lookup ? options.cloudDelivery.lookup(key) : {fingerprint:key,status:'not_found',safeToRetry:false};}, dispatch:async(packaged,settings)=>{calls.dispatch.push(packaged);return options.cloudDelivery.dispatch ? options.cloudDelivery.dispatch(packaged,settings) : {fingerprint:packaged.fingerprint,status:'sent',folderUrl:'https://drive.google.com/drive/folders/test-archive',messageId:'test-message',safeToRetry:false};} };
  context.window = context; context.globalThis = context;
  const sandbox = vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'personnel-data.js'), 'utf8'), sandbox);
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8'), end = source.lastIndexOf('  init().catch(');
  assert.ok(end > 0);
  vm.runInContext(source.slice(0, end) + '  globalThis.__app = {init,blank,sanitize,snapshot,setProject,switchView,personnelChanged,applyCloudPersonnel,startRecordAI,applyRecordAI,renderRecordAI,renderChoiceFields,choiceChanged,openPolishDialog,preparePolishTarget,startPolish,applyPolish,addSharedLink,insertSharedLink,allParticipants,refreshDeliveryConnection,checkDispatchStatus,startCloudDispatch,get state(){return state;}};\n})();', sandbox);
  await context.__app.init();
  return { api: context.__app, context, nodes, calls };
}

const setField = async (env, field, value) => { const node = env.nodes.get(field); node.value = value; await node.emit('input'); };
const review = async env => { env.nodes.get('aiReviewed').checked = true; await env.nodes.get('aiReviewed').emit('change'); };
const addLink = (env, label, url) => { env.nodes.get('sharedLinkLabel').value = label; env.nodes.get('sharedLinkUrl').value = url; env.api.addSharedLink(); };
const nextProject = (env, values = {}) => { const next = Object.assign(env.api.blank(), values); env.api.setProject(next); return next; };
const dispatchFingerprint = 'a'.repeat(64);
const dispatchProject = values => ({schema:'meeting-studio',version:1,meetingName:'雲端寄送測試',reference:'SC-TEST-001',mailTo:'test-recipient@example.test',...values});
const cloudOptions = overrides => ({cloudDelivery:{},buildPackage:async data=>({fingerprint:dispatchFingerprint,dispatchPayload:{idempotencyKey:dispatchFingerprint},files:[],filename:'test.zip',blob:new Blob(['zip']),meetingName:data.meetingName}),...overrides});
const completeMeeting = async(env,checked=true)=>{env.nodes.get('meetingCompleted').checked=checked;await env.nodes.get('meetingCompleted').emit('change');};

test('draft and project restoration preserve complete attachment filenames without shortening',async()=>{
  const name='原始會議資料'.repeat(55)+'.pdf',env=await started({schema:'meeting-studio',version:1,attachments:[{name,size:3,type:'application/pdf'}]});
  assert.equal(env.api.state.attachments[0].name,name);assert.equal(env.api.snapshot().attachments[0].name,name);
});

test('cloud delivery only reads status on init, OAuth return and focus; a restored completed form never posts or builds',async()=>{
  const env=await started(dispatchProject({meetingCompleted:true}),cloudOptions({search:'?google=connected'}));
  assert.equal(env.calls.deliveryStatus,1);assert.equal(env.calls.package,0);assert.equal(env.calls.dispatch.length,0);
  await env.api.refreshDeliveryConnection({force:true});await env.calls.windowEvents.get('focus')();
  assert.equal(env.calls.package,0);assert.equal(env.calls.dispatch.length,0);assert.equal(env.api.state.meetingCompleted,true);
  await completeMeeting(env,true);assert.equal(env.calls.package,0,'A true-to-true event is not a new user completion');
  await completeMeeting(env,false);await completeMeeting(env,true);assert.equal(env.calls.dispatch.length,1);
});

test('only a valid completion by a connected authorized school account starts one frozen dispatch',async()=>{
  for(const status of [{configured:false},{configured:true,signedIn:false},{configured:true,signedIn:true,connected:true,account:'other@example.test',canSend:true},{configured:true,signedIn:true,connected:true,account:'ntut_sc@mail.ntut.edu.tw',canSend:false}]){
    const env=await started(dispatchProject(),cloudOptions({cloudDelivery:{status:()=>status}}));await completeMeeting(env);
    assert.equal(env.calls.package,0);assert.equal(env.calls.dispatch.length,0);assert.match(env.nodes.get('toast').textContent,/尚未上傳或寄出/);
  }
  const invalid=await started(dispatchProject({mailTo:'invalid'}),cloudOptions());await completeMeeting(invalid);assert.equal(invalid.calls.package,0);
  const env=await started(dispatchProject(),cloudOptions());await completeMeeting(env);
  assert.equal(env.calls.package,1);assert.equal(env.calls.dispatch.length,1);assert.equal(env.calls.deliveryLookup.length,1);
  assert.equal(env.api.state.cloudDispatch.status,'sent');assert.match(env.nodes.get('dispatchResultText').textContent,/伺服器已確認寄出/);
  assert.equal(env.nodes.get('dispatchFolderLink').href,'https://drive.google.com/drive/folders/test-archive');assert.match(env.nodes.get('dispatchMessageId').textContent,/test-message/);
  assert.ok(env.calls.storage.some(item=>JSON.parse(item).cloudDispatch?.fingerprint===dispatchFingerprint),'The key is saved before awaiting the POST result');
});

test('rechecking the same completed data looks up the server fingerprint instead of sending it twice',async()=>{
  let reads=0;const env=await started(dispatchProject(),cloudOptions({cloudDelivery:{lookup:key=>++reads===1?{fingerprint:key,status:'not_found'}:{fingerprint:key,status:'sent',duplicate:true,messageId:'existing-mail'}}}));
  await completeMeeting(env);await completeMeeting(env,false);await completeMeeting(env);
  assert.equal(env.calls.package,2);assert.equal(env.calls.dispatch.length,1);assert.equal(env.api.state.cloudDispatch.duplicate,true);assert.match(env.nodes.get('toast').textContent,/不會重寄/);
});

test('font setup or PDF conversion failure stops a completed meeting before any archive/send POST',async()=>{
  const env=await started(dispatchProject(),cloudOptions({preparePdfs:async()=>{throw Error('請先設定標楷體與 Times New Roman');}}));
  await completeMeeting(env);assert.equal(env.calls.dispatch.length,0);assert.equal(env.api.state.cloudDispatch.phase,'not_started');assert.match(env.nodes.get('toast').textContent,/尚未開始上傳或寄出.*Times New Roman/);
});

test('editing or unchecking during package generation preserves the frozen job and warns that later edits were not sent',async()=>{
  let release;const packageReady=new Promise(resolve=>release=resolve);
  const env=await started(dispatchProject(),cloudOptions({buildPackage:async data=>{await packageReady;return {fingerprint:dispatchFingerprint,dispatchPayload:{idempotencyKey:dispatchFingerprint},files:[],meetingName:data.meetingName};}}));
  const running=completeMeeting(env);await Promise.resolve();
  await setField(env,'meetingName','後來修改的會議名稱');await completeMeeting(env,false);
  env.api.setProject(Object.assign(env.api.blank(),{meetingName:'不得取代進行中工作'}));assert.equal(env.api.state.meetingName,'後來修改的會議名稱');
  release();await running;
  assert.equal(env.calls.packageInputs[0].data.meetingName,'雲端寄送測試');assert.equal(env.calls.dispatch[0].meetingName,'雲端寄送測試');
  assert.equal(env.api.state.cloudDispatch.meetingName,'雲端寄送測試');assert.equal(env.api.state.cloudDispatch.formChanged,true);assert.equal(env.api.state.meetingCompleted,false);
  assert.match(env.nodes.get('dispatchSnapshotWarning').textContent,/並未寄送後來的修改/);
});

test('an uncertain POST is read back once and never automatically retried, including after another completion',async()=>{
  const env=await started(dispatchProject(),cloudOptions({cloudDelivery:{dispatch:async packaged=>({fingerprint:packaged.fingerprint,status:'uncertain',safeToRetry:false,message:'連線中斷，請檢查寄件備份。'})}}));
  await completeMeeting(env);assert.equal(env.calls.dispatch.length,1);assert.equal(env.calls.deliveryLookup.length,2);assert.equal(env.api.state.cloudDispatch.status,'uncertain');assert.equal(env.nodes.get('sendMeeting').hidden,true);
  await completeMeeting(env,false);await completeMeeting(env);assert.equal(env.calls.dispatch.length,1);assert.equal(env.api.state.cloudDispatch.safeToRetry,false);
  await env.api.checkDispatchStatus(true);assert.equal(env.calls.dispatch.length,1);assert.match(env.nodes.get('dispatchResultText').textContent,/Gmail/);
});

test('server-confirmed safe failures expose only an explicit retry and use the same fingerprint',async()=>{
  let read=0,posts=0;
  const env=await started(dispatchProject(),cloudOptions({cloudDelivery:{lookup:key=>++read===1?{fingerprint:key,status:'not_found'}:{fingerprint:key,status:'archived',phase:'archived',safeToRetry:true,folderUrl:'https://drive.google.com/drive/folders/retry-safe'},dispatch:packaged=>++posts===1?{fingerprint:packaged.fingerprint,status:'failed',safeToRetry:true,message:'可安全重試'}:{fingerprint:packaged.fingerprint,status:'sent',messageId:'retry-message'}}}));
  await completeMeeting(env);assert.equal(env.nodes.get('sendMeeting').hidden,false);assert.equal(env.nodes.get('sendMeeting').disabled,false);assert.equal(posts,1);
  await env.nodes.get('sendMeeting').emit('click');assert.equal(posts,2);assert.equal(env.api.state.cloudDispatch.status,'sent');assert.equal(env.nodes.get('sendMeeting').hidden,true);
});

test('safe retry refuses a rebuilt package whose fingerprint changed and keeps the original receipt',async()=>{
  let packages=0;const env=await started(dispatchProject(),cloudOptions({buildPackage:async()=>({fingerprint:++packages===1?dispatchFingerprint:'b'.repeat(64),dispatchPayload:{},files:[]}),cloudDelivery:{dispatch:packaged=>({fingerprint:packaged.fingerprint,status:'failed',safeToRetry:true})}}));
  await completeMeeting(env);await env.nodes.get('sendMeeting').emit('click');assert.equal(env.calls.dispatch.length,1);assert.equal(env.api.state.cloudDispatch.fingerprint,dispatchFingerprint);assert.match(env.nodes.get('toast').textContent,/取消並重新勾選/);
});

test('backup receipt history is cloned and sanitized without tokens; restored success is verified only with a read-only lookup',async()=>{
  const env=await started(dispatchProject(),cloudOptions());await completeMeeting(env);
  const backup=env.api.snapshot(true);backup.cloudDispatch.accessToken='secret';backup.dispatchHistory[0].refreshToken='secret';
  assert.notEqual(backup.cloudDispatch,env.api.state.cloudDispatch);assert.notEqual(backup.dispatchHistory[0],env.api.state.dispatchHistory[0]);
  const restored=await started(backup,cloudOptions({cloudDelivery:{status:()=>({configured:true,signedIn:false})}}));
  assert.equal(restored.api.state.cloudDispatch.messageId,'test-message');assert.equal(restored.api.state.cloudDispatch.accessToken,undefined);assert.equal(restored.api.state.dispatchHistory[0].refreshToken,undefined);
  assert.equal(restored.nodes.get('dispatchFolderLink').hidden,true);assert.equal(restored.nodes.get('dispatchMessageId').textContent,'');assert.match(restored.nodes.get('dispatchResultText').textContent,/本機保存/);assert.equal(restored.calls.dispatch.length,0);
  const verified=await started(backup,cloudOptions({cloudDelivery:{lookup:key=>({fingerprint:key,status:'sent',messageId:'verified-mail',folderUrl:'https://drive.google.com/drive/folders/verified'})}}));
  assert.equal(verified.calls.dispatch.length,0);assert.equal(verified.calls.package,0);assert.equal(verified.calls.deliveryLookup.length,1);assert.match(verified.nodes.get('dispatchMessageId').textContent,/verified-mail/);
});

test('auth errors remain plain messages and restoring forged Drive links cannot create a confirmed success',async()=>{
  const env=await started(dispatchProject({cloudDispatch:{fingerprint:dispatchFingerprint,status:'sent',folderUrl:'javascript:alert(1)',messageId:'<fake>',accessToken:'secret'}}),cloudOptions({search:'?google=error&google_error=ACCOUNT_MISMATCH',cloudDelivery:{status:()=>({configured:true,signedIn:false})}}));
  assert.match(env.nodes.get('toast').textContent,/指定.*ntut_sc/);assert.equal(env.api.state.cloudDispatch.folderUrl,'');assert.equal(env.nodes.get('dispatchFolderLink').hidden,true);assert.equal(env.calls.dispatch.length,0);assert.equal(env.calls.network,0);
});

test('Google diagnostics run only after an explicit click with website login and work before granting Google access',async()=>{
  const signedOut=await started(dispatchProject({meetingCompleted:true}),cloudOptions({cloudDelivery:{status:()=>({configured:true,signedIn:false})}}));
  assert.equal(signedOut.calls.diagnostics,0);await signedOut.nodes.get('checkGoogleConnection').emit('click');
  assert.equal(signedOut.calls.diagnostics,0);assert.match(signedOut.nodes.get('googleDiagnosticsStatus').textContent,/承辦人登入/);
  const env=await started(dispatchProject({meetingCompleted:true,minutesText:'必須保留的既有草稿'}),cloudOptions({cloudDelivery:{status:()=>({configured:true,signedIn:true,connected:false,canSend:false})}}));
  const before=plain(env.api.state);assert.equal(env.calls.diagnostics,0);await env.api.refreshDeliveryConnection({force:true});assert.equal(env.calls.diagnostics,0);
  await env.nodes.get('checkGoogleConnection').emit('click');
  assert.equal(env.calls.diagnostics,1);assert.equal(env.calls.dispatch.length,0);assert.equal(env.calls.package,0);assert.deepEqual(plain(env.api.state),before);
  assert.equal(env.nodes.get('googleDiagnosticsPanel').hidden,false);assert.match(env.nodes.get('googleDiagnosticsStatus').textContent,/可連線.*不代表.*授權/);
  const rows=env.nodes.get('googleDiagnosticsResults').appended.slice(-4).map(item=>item.textContent);
  assert.deepEqual(rows,['Google 登入與授權：可連線','學校帳號確認：可連線','Google 雲端硬碟：可連線','Gmail：可連線']);
  assert.equal(env.nodes.get('connectGoogle').hidden,false,'Reachability does not grant send permission');
});

test('Google diagnostics suppress duplicate clicks, render safe fixed text and keep failures out of project backups',async()=>{
  let release;const response=new Promise(resolve=>release=resolve);
  const env=await started(dispatchProject({meetingCompleted:true}),cloudOptions({cloudDelivery:{status:()=>({configured:true,signedIn:true}),diagnostics:()=>response}}));
  const first=env.nodes.get('checkGoogleConnection').emit('click');await Promise.resolve();const second=env.nodes.get('checkGoogleConnection').emit('click');
  assert.equal(env.calls.diagnostics,1);assert.equal(env.nodes.get('checkGoogleConnection').disabled,true);assert.match(env.nodes.get('googleDiagnosticsStatus').textContent,/正在檢查/);
  release({ok:true,endpoints:[{endpoint:'TOKEN',reachable:false,httpStatus:null,category:'timeout',errorName:'<script>secret</script>'},{endpoint:'PROFILE',reachable:false,httpStatus:null,category:'network_or_runtime'},{endpoint:'DRIVE',reachable:true,httpStatus:401,category:'http_response'},{endpoint:'GMAIL',reachable:true,httpStatus:401,category:'http_response'}],message:'<script>secret</script>',accessToken:'private-token'});await first;await second;
  const rows=env.nodes.get('googleDiagnosticsResults').appended.slice(-4).map(item=>item.textContent);
  assert.deepEqual(rows,['Google 登入與授權：等待逾時','學校帳號確認：暫時無法連線','Google 雲端硬碟：可連線','Gmail：可連線']);
  assert.equal(env.nodes.get('googleDiagnosticsResults').innerHTML,'');assert.doesNotMatch(env.nodes.get('googleDiagnosticsStatus').textContent,/secret|script|private/);assert.equal(env.nodes.get('checkGoogleConnection').disabled,false);
  assert.doesNotMatch(JSON.stringify(env.api.snapshot(true)),/private-token|googleDiagnostics|errorName/);assert.equal(env.api.state.meetingCompleted,true);assert.equal(env.calls.dispatch.length,0);
  const failed=await started(dispatchProject(),cloudOptions({cloudDelivery:{status:()=>({configured:true,signedIn:true}),diagnostics:()=>{throw new Error('private Google details');}}}));
  await failed.nodes.get('checkGoogleConnection').emit('click');assert.match(failed.nodes.get('googleDiagnosticsStatus').textContent,/無法取得.*沒有寄信/);assert.doesNotMatch(failed.nodes.get('googleDiagnosticsStatus').textContent,/private Google/);assert.equal(failed.calls.dispatch.length,0);
});

test('Google authorization connection failures have specific persistent safe messages without automatically diagnosing or sending',async()=>{
  for(const [code,expected] of [['GOOGLE_TOKEN_UNAVAILABLE',/無法完成 Google 授權連線/],['GOOGLE_PROFILE_UNAVAILABLE',/未能確認學校帳號/],['GOOGLE_REFRESH_UNAVAILABLE',/無法更新 Google 授權/],['GOOGLE_UNAVAILABLE',/無法連上 Google/],['GOOGLE_TOKEN_REDIRECT',/授權連線收到非預期回應/],['GOOGLE_PROFILE_REDIRECT',/確認學校帳號時收到非預期回應/],['GOOGLE_REFRESH_REDIRECT',/更新 Google 授權時收到非預期回應/]]){
    const env=await started(dispatchProject({meetingCompleted:true}),cloudOptions({search:'?google=error&google_error='+code,cloudDelivery:{status:()=>({configured:true,signedIn:true})}}));
    assert.equal(env.nodes.get('googleAuthNotice').hidden,false);assert.match(env.nodes.get('googleAuthNotice').textContent,expected);assert.match(env.nodes.get('googleAuthNotice').textContent,/檢查 Google 連線/);
    assert.equal(env.calls.diagnostics,0);assert.equal(env.calls.package,0);assert.equal(env.calls.dispatch.length,0);assert.equal(env.api.state.meetingCompleted,true);
  }
});

test('an unexpected Google redirect is shown as abnormal even when its host responded',async()=>{
  const env=await started(dispatchProject(),cloudOptions({cloudDelivery:{status:()=>({configured:true,signedIn:true}),diagnostics:()=>({ok:true,endpoints:['TOKEN','PROFILE','DRIVE','GMAIL'].map(endpoint=>({endpoint,reachable:true,httpStatus:endpoint==='TOKEN'?302:401,category:endpoint==='TOKEN'?'unexpected_redirect':'http_response'}))})}}));
  await env.nodes.get('checkGoogleConnection').emit('click');
  const rows=env.nodes.get('googleDiagnosticsResults').appended.slice(-4).map(item=>item.textContent);
  assert.equal(rows[0],'Google 登入與授權：非預期重新導向');assert.match(env.nodes.get('googleDiagnosticsStatus').textContent,/部分 Google 服務暫時無法連線/);assert.equal(env.calls.dispatch.length,0);assert.equal(env.calls.package,0);
});

test('v10 initializes without starting AI downloads and populates people, regulation committees and exact locations', async () => {
  const env = await started();
  assert.equal(env.calls.ai.length, 0); assert.equal(env.calls.network, 0); assert.equal(env.calls.package, 0);
  const person = env.api.state.personnelDirectory[0];
  for (const id of ['chairChoice', 'convenerChoice', 'recorderChoice']) assert.ok(env.nodes.get(id).innerHTML.includes(person.name));
  for (const name of env.context.MeetingRegulations.committees) assert.ok(env.nodes.get('headerTitleChoice').innerHTML.includes(name));
  const locations = [...env.nodes.get('locationChoice').innerHTML.matchAll(/<option value="([^"]*)">/g)].map(match => match[1]).filter(value => value && value !== '__custom__');
  assert.deepEqual(locations, ['學生活動中心三樓學生議會辦公室', '學生活動中心三樓公共空間', '學生活動中心三樓學生自治會辦公室']);
  assert.match(env.nodes.get('regulationReferences').innerHTML, /學生議會議事規則/);
  assert.equal(env.nodes.get('chair').hidden, true);
});

test('dropdown choices change backing document fields, while custom and restored legacy values survive', async () => {
  const env = await started(), person = env.api.state.personnelDirectory[0];
  env.nodes.get('chairChoice').value = person.name; await env.nodes.get('chairChoice').emit('change');
  assert.equal(env.api.state.chair, person.name); assert.equal(env.nodes.get('chair').value, person.name); assert.equal(env.nodes.get('chair').hidden, true);
  env.nodes.get('chairChoice').value = '__custom__'; env.api.choiceChanged('chair');
  assert.equal(env.nodes.get('chair').hidden, false); assert.equal(env.api.state.chair, person.name, 'Opening custom entry must not erase an existing name');
  await setField(env, 'chair', '外聘主席（自填）');
  await setField(env, 'location', '舊會議的自訂地點'); await setField(env, 'headerTitle', '115 年自訂任務委員會');
  const restored = await started(env.api.snapshot(true));
  for (const [field, value] of [['chair', '外聘主席（自填）'], ['location', '舊會議的自訂地點'], ['headerTitle', '115 年自訂任務委員會']]) {
    assert.equal(restored.api.state[field], value); assert.equal(restored.nodes.get(field + 'Choice').value, '__custom__'); assert.equal(restored.nodes.get(field).hidden, false);
  }
});

test('refreshing directory choices retains filled names and escapes newly supplied option labels', async () => {
  const env = await started(); nextProject(env, { chair: '已填主席', convener: '原召集人', recorder: '原紀錄人' });
  env.api.state.personnelDirectory.push({ id: 'new-cloud-name', name: '<新增人員>', role: '委員', unit: '測試委員會' });
  env.api.renderChoiceFields();
  assert.equal(env.api.state.chair, '已填主席'); assert.equal(env.api.state.convener, '原召集人'); assert.equal(env.api.state.recorder, '原紀錄人');
  assert.equal(env.nodes.get('chairChoice').value, '__custom__'); assert.match(env.nodes.get('chairChoice').innerHTML, /&lt;新增人員&gt;/); assert.doesNotMatch(env.nodes.get('chairChoice').innerHTML, /<新增人員>/);
  assert.match(env.nodes.get('headerTitleChoice').innerHTML, /測試委員會/); assert.equal(env.calls.network, 0);
});

test('roster renders unit and role in distinct escaped cells', async () => {
  const env = await started(); nextProject(env, { participants: [{ name: '測試人員', className: '測試班', studentId: 'TEST-123', unit: '行政<單位>', role: '文書&幹部', category: 'present' }] });
  const cells = [...env.nodes.get('rosterRows').innerHTML.matchAll(/<td>([\s\S]*?)<\/td>/g)].map(match => match[1]);
  assert.equal(cells.length, 7); assert.equal(cells[2], '行政&lt;單位&gt;'); assert.equal(cells[3], '文書&amp;幹部');
  assert.match(html, /<th>單位<\/th><th>職稱<\/th><th>出席類別<\/th>/);
});

test('all attendance categories default to CC and an optional To can be supplied independently', async () => {
  const env = await started(); nextProject(env, { meetingName: '寄送測試', participants: ['present', 'observer', 'copy'].map((category, index) => ({ name: '測試人員' + index, category, email: 'person' + index + '@example.test' })) });
  assert.match(env.nodes.get('deliveryTo').textContent, /未指定.*CC/);
  for (let index = 0; index < 3; index++) assert.match(env.nodes.get('deliveryCc').textContent, new RegExp('person' + index + '@example\\.test'));
  assert.equal(env.nodes.get('downloadDelivery').disabled, false, 'A CC-only draft is valid without inventing a To recipient');
  await setField(env, 'mailTo', 'chair@example.test');
  assert.equal(env.nodes.get('deliveryTo').textContent, 'chair@example.test'); assert.match(env.nodes.get('deliveryContacts').innerHTML, /<td>出席<\/td>/);
  assert.equal(env.calls.package, 0); assert.equal(env.calls.network, 0);
});

test('shared links reject unsafe, duplicate and excessive inputs and escape names in rendered markup', async () => {
  const env = await started(), count = env.api.state.sharedLinks.length;
  for (const url of ['http://example.test/file', 'javascript:alert(1)', 'https://user:secret@example.test/file', 'https://example.test/has space', 'https://example.test/' + 'a'.repeat(2001)]) {
    addLink(env, '不接受的連結', url); assert.equal(env.api.state.sharedLinks.length, count);
  }
  addLink(env, '', 'https://example.test/empty'); addLink(env, 'a'.repeat(101), 'https://example.test/long-name'); assert.equal(env.api.state.sharedLinks.length, count);
  addLink(env, '<script>測試 & "共用"</script>', 'https://example.test/materials');
  assert.equal(env.api.state.sharedLinks.length, count + 1); assert.match(env.nodes.get('sharedLinksList').innerHTML, /&lt;script&gt;測試 &amp; &quot;共用&quot;&lt;\/script&gt;/); assert.doesNotMatch(env.nodes.get('sharedLinksList').innerHTML, /<script>/);
  addLink(env, '相同網址', 'https://example.test/materials'); assert.equal(env.api.state.sharedLinks.length, count + 1); assert.match(env.nodes.get('toast').textContent, /已在清單/);
  const tooMany = env.api.blank(); tooMany.sharedLinks = Array.from({ length: 31 }, (_, index) => ({ label: 'link' + index, url: 'https://example.test/' + index }));
  assert.throws(() => env.api.sanitize(tooMany, false), /最多 30 筆/);
});

test('shared links clone into backups, survive a new meeting and enter mail only once', async () => {
  const env = await started(); addLink(env, '會議附件', 'https://example.test/meeting-files');
  const link = env.api.state.sharedLinks.at(-1), backup = env.api.snapshot(true);
  backup.sharedLinks.at(-1).label = '外部修改'; assert.equal(link.label, '會議附件');
  env.api.state.meetingCompleted = true; env.api.insertSharedLink(link.id);
  assert.match(env.api.state.mailBody, /會議附件：\nhttps:\/\/example\.test\/meeting-files/); assert.equal(env.api.state.meetingCompleted, false);
  const body = env.api.state.mailBody; env.api.insertSharedLink(link.id); assert.equal(env.api.state.mailBody, body);
  const restored = await started(env.api.snapshot(true)); assert.ok(restored.api.state.sharedLinks.some(item => item.url === link.url));
  await restored.nodes.get('newProject').emit('click');
  assert.ok(restored.api.state.sharedLinks.some(item => item.url === link.url)); assert.equal(restored.api.state.mailBody, ''); assert.equal(restored.api.state.meetingName, '');
});

for (const [section, field, modelSection] of [['proposal', 'outline', 'outline'], ['minutes', 'minutesText', 'minutes'], ['delivery', 'mailBody', 'delivery']]) {
  test('AI ' + section + ' suggestions preserve originals until reviewed, then apply with appropriate completion invalidation', async () => {
    const env = await started(); nextProject(env, { meetingName: 'AI測試會議', [field]: '既有原文', meetingCompleted: true, minutesReviewed: true });
    env.api.openPolishDialog(section);
    env.nodes.get('aiTarget').value = field; env.api.preparePolishTarget();
    assert.equal(env.calls.ai.length, 0, 'Opening the preview must not start a model download'); assert.equal(env.nodes.get('aiOriginal').value, '既有原文'); assert.equal(env.nodes.get('aiOriginal').readOnly, true);
    await env.api.startPolish();
    assert.equal(env.calls.ai.length, 1); assert.equal(env.calls.ai[0].section, modelSection); assert.match(env.calls.ai[0].referenceText, /學生議會議事規則/);
    assert.equal(env.api.state[field], '既有原文'); assert.equal(env.api.state.meetingCompleted, true); assert.equal(env.api.state.minutesReviewed, true); assert.equal(env.nodes.get('aiApply').disabled, true);
    await env.api.applyPolish(); assert.equal(env.api.state[field], '既有原文');
    await review(env); assert.equal(env.nodes.get('aiApply').disabled, false); await env.api.applyPolish();
    assert.equal(env.api.state[field], '已潤飾：既有原文'); assert.equal(env.api.state.meetingCompleted, false); assert.equal(env.nodes.get('aiDialog').open, false);
    assert.equal(env.api.state.minutesReviewed, section === 'delivery', 'Only editing meeting content invalidates the minutes review'); assert.equal(env.calls.network, 0); assert.equal(env.calls.package, 0);
  });
}

test('proposal target changes use the selected field and edited suggestions require a fresh review', async () => {
  const env = await started(); nextProject(env, { outline: '原大綱', explanation: '原說明' });
  env.api.openPolishDialog('proposal'); env.nodes.get('aiTarget').value = 'explanation'; await env.nodes.get('aiTarget').emit('change');
  assert.equal(env.nodes.get('aiOriginal').value, '原說明'); await env.api.startPolish(); await review(env);
  env.nodes.get('aiSuggestion').value = '人工修正後的說明'; await env.nodes.get('aiSuggestion').emit('input');
  assert.equal(env.nodes.get('aiReviewed').checked, false); assert.equal(env.nodes.get('aiApply').disabled, true); await env.api.applyPolish(); assert.equal(env.api.state.explanation, '原說明');
  await review(env); await env.api.applyPolish(); assert.equal(env.api.state.explanation, '人工修正後的說明'); assert.equal(env.api.state.outline, '原大綱'); assert.equal(env.calls.ai[0].section, 'proposal');
});

test('truncated AI output cannot be applied even when marked reviewed', async () => {
  const env = await started(null, { polish: async () => ({ text: '不完整結果', truncated: true }) }); nextProject(env, { minutesText: '完整原文' });
  env.api.openPolishDialog('minutes'); await env.api.startPolish(); await review(env);
  assert.equal(env.nodes.get('aiApply').disabled, true); assert.match(env.nodes.get('aiStatus').textContent, /不可套用/); await env.api.applyPolish(); assert.equal(env.api.state.minutesText, '完整原文');
});

test('changing the source text or meeting context prevents stale AI suggestions from overwriting it', async () => {
  const env = await started(); nextProject(env, { meetingName: '第一版會議', outline: '原大綱' });
  env.api.openPolishDialog('proposal'); await env.api.startPolish(); await setField(env, 'outline', '較新的手動原文'); await review(env); await env.api.applyPolish();
  assert.equal(env.api.state.outline, '較新的手動原文'); assert.match(env.nodes.get('toast').textContent, /已變更/);
  env.api.openPolishDialog('proposal'); await env.api.startPolish(); await setField(env, 'meetingName', '更名後會議'); await review(env); await env.api.applyPolish();
  assert.equal(env.api.state.outline, '較新的手動原文'); assert.equal(env.api.state.meetingName, '更名後會議'); assert.match(env.nodes.get('toast').textContent, /已變更/);
});

test('changing AI input or regulation selection invalidates an existing custom result', async () => {
  const env = await started(); env.api.openPolishDialog('proposal'); env.nodes.get('aiTarget').value = 'custom'; await env.nodes.get('aiTarget').emit('change');
  env.nodes.get('aiOriginal').value = '第一段'; await env.nodes.get('aiOriginal').emit('input'); await env.api.startPolish(); await review(env);
  env.nodes.get('aiOriginal').value = '修改後的段落'; await env.nodes.get('aiOriginal').emit('input'); assert.equal(env.nodes.get('aiApply').disabled, true); await env.api.applyPolish(); assert.equal(env.calls.clipboard.length, 0);
  await env.api.startPolish(); await review(env); env.nodes.get('aiUseRegulations').checked = false; await env.nodes.get('aiUseRegulations').emit('change'); assert.equal(env.nodes.get('aiApply').disabled, true);
  await env.api.startPolish(); assert.equal(env.calls.ai.at(-1).referenceText, '');
});

test('custom AI text copies only the reviewed result and never changes meeting fields', async () => {
  const env = await started(); nextProject(env, { outline: '保留原大綱', minutesText: '保留原紀錄', mailBody: '保留原郵件', meetingCompleted: true, minutesReviewed: true });
  env.api.openPolishDialog('minutes'); env.nodes.get('aiTarget').value = 'custom'; env.api.preparePolishTarget();
  assert.equal(env.nodes.get('aiOriginal').readOnly, false); assert.equal(env.nodes.get('aiApply').textContent, '複製建議文字');
  env.nodes.get('aiOriginal').value = '另外貼上的段落'; await env.api.startPolish(); await review(env); await env.api.applyPolish();
  assert.deepEqual(env.calls.clipboard, ['已潤飾：另外貼上的段落']); assert.equal(env.api.state.outline, '保留原大綱'); assert.equal(env.api.state.minutesText, '保留原紀錄'); assert.equal(env.api.state.mailBody, '保留原郵件'); assert.equal(env.api.state.meetingCompleted, true); assert.equal(env.api.state.minutesReviewed, true);
});

test('canceling or failing model generation preserves the original and offers no apply action', async () => {
  const env = await started(null, { polish: (_input, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('已停止')))) }); nextProject(env, { minutesText: '取消前原紀錄' });
  env.api.openPolishDialog('minutes'); const pending = env.api.startPolish(); assert.equal(env.nodes.get('aiStart').disabled, true);
  await env.nodes.get('aiCancelGeneration').emit('click'); await pending;
  assert.equal(env.api.state.minutesText, '取消前原紀錄'); assert.match(env.nodes.get('aiStatus').textContent, /尚未修改原文.*已停止/); assert.equal(env.nodes.get('aiApply').disabled, true); assert.equal(env.nodes.get('aiStart').disabled, false);
  env.context.MeetingAI.polish = async () => { throw Error('模型讀取失敗'); }; await env.api.startPolish();
  assert.equal(env.api.state.minutesText, '取消前原紀錄'); assert.match(env.nodes.get('aiStatus').textContent, /尚未修改原文.*模型讀取失敗/); assert.equal(env.nodes.get('aiApply').disabled, true);
});

test('switching projects while the model is running discards a late result', async () => {
  let finish;
  const env = await started(null, { polish: () => new Promise(resolve => { finish = resolve; }) }); nextProject(env, { meetingName: '舊會議', outline: '舊原文' });
  env.api.openPolishDialog('proposal'); const pending = env.api.startPolish(); nextProject(env, { meetingName: '新會議', outline: '新原文' }); finish({ text: '過期的結果', truncated: false }); await pending;
  await review(env); await env.api.applyPolish(); assert.equal(env.api.state.meetingName, '新會議'); assert.equal(env.api.state.outline, '新原文'); assert.equal(env.nodes.get('aiApply').disabled, true); assert.equal(env.nodes.get('aiDialog').open, false);
});

const editResolutionField = async (env, item, field, value) => {
  const parent = new Element(); parent.dataset.resolutionId = item.id;
  const input = new Element(); input.parent = parent; input.dataset.resolutionField = field; input.value = value;
  await env.nodes.get('resolutionList').emit('input', { target: input });
  return parent;
};

test('manual and extracted tracking entries start with a blank prior meeting reference independent of the current meeting and proposal code', async () => {
  const env = await started(); nextProject(env, { reference: 'SC-CURRENT-001', previousCode: 'PREVIOUS-PROPOSAL-001', minutesText: '決議：請秘書處彙整會議資料。' });
  await env.nodes.get('addResolution').emit('click'); await env.nodes.get('syncResolutions').emit('click');
  assert.equal(env.api.state.resolutions.length, 2);
  assert.ok(env.api.state.resolutions.some(item => item.origin === 'manual')); assert.ok(env.api.state.resolutions.some(item => item.origin === 'auto'));
  for (const item of env.api.state.resolutions) assert.equal(item.previousMeetingReference, '');
  assert.equal(env.api.state.reference, 'SC-CURRENT-001'); assert.equal(env.api.state.previousCode, 'PREVIOUS-PROPOSAL-001');
});

test('prior meeting references survive backup restore, legacy entries default empty and imported values are bounded', async () => {
  const env = await started(), next = env.api.blank();
  next.resolutions = [{ text: '舊版未填字號', origin: 'manual' }, { text: '承接前次決議', previousMeetingReference: 'SC-PREVIOUS-' + 'x'.repeat(310), origin: 'auto' }];
  env.api.setProject(env.api.sanitize(next, true));
  assert.equal(env.api.state.resolutions[0].previousMeetingReference, ''); assert.equal(env.api.state.resolutions[1].previousMeetingReference.length, 300);
  const original = env.api.state.resolutions[1].previousMeetingReference, backup = env.api.snapshot(true);
  backup.resolutions[1].previousMeetingReference = '外部修改'; assert.equal(env.api.state.resolutions[1].previousMeetingReference, original);
  const restored = await started(env.api.snapshot(true));
  assert.equal(restored.api.state.resolutions[0].previousMeetingReference, ''); assert.equal(restored.api.state.resolutions[1].previousMeetingReference, original);
  assert.equal(restored.calls.network, 0); assert.equal(restored.calls.package, 0);
});

test('editing a prior meeting reference invalidates confirmation, escapes its markup and retains the separate current reference', async () => {
  const env = await started(); nextProject(env, { reference: 'SC-CURRENT-002', previousCode: 'PROPOSAL-002', meetingCompleted: true, minutesReviewed: true, resolutions: [{ id: 'resolution-security', text: '既有決議', previousMeetingReference: '', status: 'confirmed', origin: 'auto' }] });
  const item = env.api.state.resolutions[0], attack = 'SC-123" onfocus="alert(1)<script>&';
  const parent = await editResolutionField(env, item, 'previousMeetingReference', attack);
  assert.equal(item.previousMeetingReference, attack); assert.equal(item.status, 'pending'); assert.equal(item.origin, 'auto'); assert.equal(env.api.state.meetingCompleted, false); assert.equal(env.api.state.minutesReviewed, false);
  assert.equal(parent.querySelector('[data-resolution-field="confirmed"]').checked, false); assert.equal(parent.querySelector('[data-resolution-field="status"]').value, 'pending');
  env.api.setProject(env.api.state);
  const markup = env.nodes.get('resolutionList').innerHTML;
  assert.match(markup, /上次會議字號（選填）/); assert.match(markup, /data-resolution-field="previousMeetingReference" maxlength="300"/); assert.match(markup, /SC-123&quot; onfocus=&quot;alert\(1\)&lt;script&gt;&amp;/);
  assert.doesNotMatch(markup, /value="SC-123" onfocus=|<script>/); assert.ok(markup.indexOf('previousMeetingReference') < markup.indexOf('data-resolution-field="owner"'));
  await editResolutionField(env, item, 'previousMeetingReference', 'z'.repeat(350)); assert.equal(item.previousMeetingReference.length, 300);
  assert.equal(env.api.state.reference, 'SC-CURRENT-002'); assert.equal(env.api.state.previousCode, 'PROPOSAL-002');
});

test('re-extracting the same decision keeps its prior meeting reference while newly found decisions start empty', async () => {
  const env = await started(); nextProject(env, { reference: 'SC-CURRENT-003', minutesText: '決議：請秘書處彙整會議資料。' });
  await env.nodes.get('syncResolutions').emit('click');
  const first = env.api.state.resolutions[0]; await editResolutionField(env, first, 'previousMeetingReference', 'SC-PREVIOUS-021');
  await setField(env, 'minutesText', '決議：請秘書處彙整會議資料。\n決議：請財務委員會提供預算資料。'); await env.nodes.get('syncResolutions').emit('click');
  assert.equal(env.api.state.resolutions.length, 2);
  assert.equal(env.api.state.resolutions.find(item => item.text === first.text).previousMeetingReference, 'SC-PREVIOUS-021');
  assert.equal(env.api.state.resolutions.find(item => item.text !== first.text).previousMeetingReference, '');
  const restored = await started(env.api.snapshot(true));
  await restored.nodes.get('syncResolutions').emit('click'); assert.equal(restored.api.state.resolutions.find(item => item.text === first.text).previousMeetingReference, 'SC-PREVIOUS-021');
});

test('proposal author and unit dropdowns save independent raw values and restore their selections from backup', async () => {
  const env = await started();
  nextProject(env, { personnelDirectory: env.context.MeetingPersonnel.normalizeDirectory([
    { id: 'proposal-person-a', name: '測試提案人甲', role: '代表', unit: '秘書處／文書處、財務委員會' },
    { id: 'proposal-person-b', name: '測試提案人乙', role: '委員', unit: '學生權益委員會' }
  ]) });
  env.nodes.get('proposalUnitChoice').value = '秘書處／文書處'; await env.nodes.get('proposalUnitChoice').emit('change');
  assert.equal(env.api.state.proposalUnit, '秘書處／文書處'); assert.equal(env.api.state.proposalAuthor, '', 'Choosing a unit must not infer its author');
  env.nodes.get('proposalAuthorChoice').value = '測試提案人甲'; await env.nodes.get('proposalAuthorChoice').emit('change');
  assert.equal(env.api.state.proposalAuthor, '測試提案人甲'); assert.equal(env.nodes.get('proposalAuthor').value, '測試提案人甲'); assert.equal(env.nodes.get('proposalAuthor').hidden, true);
  env.nodes.get('proposalAuthorChoice').value = '測試提案人乙'; await env.nodes.get('proposalAuthorChoice').emit('change');
  assert.equal(env.api.state.proposalUnit, '秘書處／文書處', 'Changing the author must keep the independently chosen unit');
  const backup = env.api.snapshot(true), restored = await started(backup);
  assert.equal(restored.api.state.proposalAuthor, '測試提案人乙'); assert.equal(restored.nodes.get('proposalAuthorChoice').value, '測試提案人乙'); assert.equal(restored.nodes.get('proposalAuthor').hidden, true);
  assert.equal(restored.api.state.proposalUnit, '秘書處／文書處'); assert.equal(restored.nodes.get('proposalUnitChoice').value, '秘書處／文書處'); assert.equal(restored.nodes.get('proposalUnit').hidden, true);
});

test('custom proposal author and unit retain legacy values and allow editing without erasing the other field', async () => {
  const env = await started(); nextProject(env, { proposalAuthor: '外聘提案人（舊資料）', proposalUnit: '115 年專案聯合小組' });
  for (const [field, value] of [['proposalAuthor', '外聘提案人（舊資料）'], ['proposalUnit', '115 年專案聯合小組']]) {
    assert.equal(env.nodes.get(field + 'Choice').value, '__custom__'); assert.equal(env.nodes.get(field).hidden, false);
    env.nodes.get(field + 'Choice').value = '__custom__'; await env.nodes.get(field + 'Choice').emit('change'); assert.equal(env.api.state[field], value);
  }
  await setField(env, 'proposalAuthor', '自填新提案人'); assert.equal(env.api.state.proposalUnit, '115 年專案聯合小組');
  await setField(env, 'proposalUnit', '自填聯名提案單位');
  const restored = await started(env.api.snapshot(true));
  for (const [field, value] of [['proposalAuthor', '自填新提案人'], ['proposalUnit', '自填聯名提案單位']]) {
    assert.equal(restored.api.state[field], value); assert.equal(restored.nodes.get(field).value, value); assert.equal(restored.nodes.get(field + 'Choice').value, '__custom__'); assert.equal(restored.nodes.get(field).hidden, false);
  }
});

test('cloud directory refresh updates both proposal dropdowns while retaining already filled author and unit', async () => {
  const env = await started();
  nextProject(env, { proposalAuthor: '原提案人', proposalUnit: '原提案單位', personnelDirectory: env.context.MeetingPersonnel.normalizeDirectory([{ id: 'proposal-old', name: '原提案人', unit: '原提案單位' }]) });
  assert.equal(env.nodes.get('proposalAuthorChoice').value, '原提案人'); assert.equal(env.nodes.get('proposalUnitChoice').value, '原提案單位');
  env.api.applyCloudPersonnel([{ id: 'proposal-new', name: '新增<提案人>', role: '委員', unit: '秘書處／文書處、財務委員會' }]);
  assert.match(env.nodes.get('proposalAuthorChoice').innerHTML, /新增&lt;提案人&gt;/); assert.doesNotMatch(env.nodes.get('proposalAuthorChoice').innerHTML, /<提案人>/);
  assert.match(env.nodes.get('proposalUnitChoice').innerHTML, /value="秘書處／文書處"/); assert.match(env.nodes.get('proposalUnitChoice').innerHTML, /value="財務委員會"/); assert.doesNotMatch(env.nodes.get('proposalUnitChoice').innerHTML, /value="秘書處／文書處、財務委員會"/);
  assert.equal(env.api.state.proposalAuthor, '原提案人'); assert.equal(env.api.state.proposalUnit, '原提案單位');
  for (const field of ['proposalAuthor', 'proposalUnit']) { assert.equal(env.nodes.get(field + 'Choice').value, '__custom__'); assert.equal(env.nodes.get(field).hidden, false); }
  env.api.applyCloudPersonnel([{ id: 'proposal-old', name: '原提案人', unit: '原提案單位' }, { id: 'proposal-new', name: '新增<提案人>', role: '委員', unit: '財務委員會' }]);
  assert.equal(env.nodes.get('proposalAuthorChoice').value, '原提案人'); assert.equal(env.nodes.get('proposalUnitChoice').value, '原提案單位');
  assert.equal(env.calls.network, 0); assert.equal(env.calls.package, 0);
});

const organizedFixture = input => { const lines=input.text.split('\n'), index=Math.max(0,lines.findIndex(line=>line.includes('決議'))); return { minutesText: '壹、提案討論\n  一、確認彙整方式\n    (一)決議\n      1.決議：由秘書處彙整問卷。', resolutions: [{text:'由秘書處彙整問卷。',sourceLine:index+1,sourceText:lines[index]}], truncated:false }; };
const importText = (env, text, name = 'test-transcript.txt') => env.nodes.get('transcriptFile').emit('change', { target: { files: [new File([text], name)], value: name } });

test('import automatically organizes a reviewable AI draft and preserves old minutes until explicit application', async () => {
  const env = await started(undefined, { organize: async input => organizedFixture(input) });
  nextProject(env, { minutesText:'原有紀錄', minutesReviewed:true, resolutions:[{id:'manual',text:'人工保留決議',origin:'manual',status:'confirmed'}] });
  await importText(env, '主席：決議：由秘書處彙整問卷。');
  assert.equal(env.calls.organize.length, 1); assert.equal(env.calls.network, 0); assert.equal(env.calls.package, 0);
  assert.equal(env.api.state.minutesText, '原有紀錄'); assert.equal(env.api.state.resolutions[0].text, '人工保留決議');
  assert.match(env.nodes.get('aiRecordText').value, /壹、提案討論/); assert.match(env.nodes.get('aiRecordDecisions').innerHTML, /逐字稿第 1 行/);
  assert.equal(env.nodes.get('applyAIRecord').disabled, true);
  const restored = await started(env.api.snapshot(true));
  assert.equal(restored.nodes.get('aiRecordPreview').hidden, false); assert.equal(restored.nodes.get('applyAIRecord').disabled, true);
  restored.nodes.get('aiRecordReviewed').checked = true; await restored.nodes.get('aiRecordReviewed').emit('change');
  assert.equal(restored.nodes.get('applyAIRecord').disabled, false); await restored.nodes.get('applyAIRecord').emit('click');
  assert.match(restored.api.state.minutesText, /壹、提案討論/); assert.equal(restored.api.state.transcript, '主席：決議：由秘書處彙整問卷。');
  assert.equal(restored.api.state.minutesReviewed, false); assert.equal(restored.api.state.aiRecordDraft, null);
  assert.equal(restored.api.state.resolutions.length, 2); assert.equal(restored.api.state.resolutions[0].sourceKind, 'transcript'); assert.equal(restored.api.state.resolutions[0].status, 'pending');
  assert.equal(restored.api.state.resolutions[1].origin, 'manual');
});

test('automatic organization can be disabled and SRT imports remain available for a later manual AI run', async () => {
  const env = await started(undefined, { organize: async input => organizedFixture(input) });
  env.nodes.get('autoOrganize').checked = false; await env.nodes.get('autoOrganize').emit('change');
  await importText(env, '1\n00:00:00,000 --> 00:00:02,000\n主席：決議：由秘書處彙整問卷。', 'test.srt');
  assert.equal(env.calls.organize.length, 0); assert.doesNotMatch(env.api.state.transcript, /-->/);
  await env.nodes.get('organizeMinutes').emit('click'); assert.equal(env.calls.organize.length, 1); assert.equal(env.api.state.minutesText, '');
  const restored = await started(env.api.snapshot(true)); assert.equal(restored.api.state.autoOrganize, false); assert.equal(restored.calls.organize.length, 0);
});

test('successful media transcription automatically starts AI organization after releasing transcription controls', async () => {
  let env;
  env = await started(undefined, { transcribe: async () => ({text:'主席：決議：由秘書處彙整問卷。',chunks:[]}), organize: async input => { assert.equal(env.nodes.get('startTranscription').disabled, false); return organizedFixture(input); } });
  await env.nodes.get('mediaFile').emit('change', {target:{files:[new File(['fake-audio'], 'test.wav', {type:'audio/wav'})]}});
  await env.nodes.get('startTranscription').emit('click');
  assert.equal(env.calls.organize.length, 1); assert.match(env.calls.organize[0].text, /【錄音：test.wav/); assert.equal(env.nodes.get('aiRecordPreview').hidden, false);
});

test('changing the meeting during AI organization aborts the old job and rejects its late result', async () => {
  let finish, signal;
  const env = await started(undefined, { organize: (input, controls) => { signal=controls.signal; return new Promise(resolve=>{finish=()=>resolve(organizedFixture(input));}); } });
  nextProject(env, {transcript:'主席：決議：由秘書處彙整問卷。',minutesText:'原有紀錄'});
  const running = env.nodes.get('organizeMinutes').emit('click'); await Promise.resolve();
  nextProject(env, {meetingName:'新會議',minutesText:'新會議原稿'}); assert.equal(signal.aborted, true);
  finish(); await running; assert.equal(env.api.state.minutesText, '新會議原稿'); assert.equal(env.api.state.aiRecordDraft, null);
});

test('cancelled or failed AI organization leaves both source and current minutes intact', async () => {
  const env = await started(undefined, { organize: (_input, controls) => new Promise((_resolve,reject)=>controls.signal.addEventListener('abort',()=>reject(Object.assign(new Error('cancel'),{name:'AbortError'})))) });
  nextProject(env, {transcript:'原逐字稿',minutesText:'原紀錄'});
  const running = env.nodes.get('organizeMinutes').emit('click'); await Promise.resolve(); await env.nodes.get('cancelOrganize').emit('click'); await running;
  assert.equal(env.api.state.transcript,'原逐字稿'); assert.equal(env.api.state.minutesText,'原紀錄'); assert.equal(env.api.state.aiRecordDraft,null); assert.equal(env.nodes.get('organizeMinutes').disabled,false);
  const failed = await started(undefined, {organize:async()=>{throw new Error('model unavailable');}});
  nextProject(failed,{transcript:'原逐字稿',minutesText:'原紀錄'}); await failed.nodes.get('organizeMinutes').emit('click');
  assert.equal(failed.api.state.minutesText,'原紀錄'); assert.match(failed.nodes.get('organizeStatus').textContent,/model unavailable/);
});

test('a completed AI preview cannot replace minutes edited afterwards and incomplete output cannot be applied', async () => {
  const env = await started(undefined, { organize: async input => organizedFixture(input) });
  nextProject(env,{transcript:'主席：決議：由秘書處彙整問卷。'}); await env.nodes.get('organizeMinutes').emit('click');
  await setField(env,'minutesText','後來手動修改的紀錄'); env.nodes.get('aiRecordReviewed').checked=true; await env.nodes.get('applyAIRecord').emit('click');
  assert.equal(env.api.state.minutesText,'後來手動修改的紀錄'); assert.equal(env.nodes.get('applyAIRecord').disabled,true);
  const incomplete=await started(undefined,{organize:async input=>({...organizedFixture(input),truncated:true})});
  nextProject(incomplete,{transcript:'來源逐字稿'}); await incomplete.nodes.get('organizeMinutes').emit('click');
  assert.equal(incomplete.api.state.aiRecordDraft,null); assert.equal(incomplete.api.state.minutesText,'');
});

test('AI application retains unmatched tracked decisions and re-extraction relocates transcript evidence', async () => {
  const env=await started(undefined,{organize:async input=>organizedFixture(input)});
  nextProject(env,{transcript:'主席：決議：由秘書處彙整問卷。',resolutions:[{id:'tracked',text:'先前持續追蹤案',origin:'auto',status:'completed',previousMeetingReference:'SC-220001',owner:'秘書處'}]});
  await env.nodes.get('organizeMinutes').emit('click'); env.nodes.get('aiRecordReviewed').checked=true; await env.nodes.get('applyAIRecord').emit('click');
  assert.equal(env.api.state.resolutions.find(item=>item.text==='先前持續追蹤案').previousMeetingReference,'SC-220001');
  await setField(env,'transcript','新增前言\n主席：決議：由秘書處彙整問卷。'); await env.nodes.get('syncResolutions').emit('click');
  const decision=env.api.state.resolutions.find(item=>item.text==='由秘書處彙整問卷。'); assert.equal(decision.sourceLine,2); assert.equal(decision.sourceKind,'transcript');
  await setField(env,'transcript','已替換來源'); await env.nodes.get('syncResolutions').emit('click');
  assert.equal(env.api.state.resolutions.find(item=>item.text==='由秘書處彙整問卷。').sourceKind,'minutes');
});

test('restored AI previews with invalid transcript evidence cannot become applicable', async () => {
  const env=await started(undefined,{organize:async input=>organizedFixture(input)}); nextProject(env,{transcript:'主席：決議：由秘書處彙整問卷。'});
  await env.nodes.get('organizeMinutes').emit('click'); const backup=env.api.snapshot(true); backup.aiRecordDraft.resolutions[0].sourceLine=999;
  const restored=await started(backup); assert.equal(restored.api.state.aiRecordDraft,null); assert.equal(restored.nodes.get('applyAIRecord').disabled,true);
});

const reviewRecord = async env => { env.nodes.get('aiRecordReviewed').checked = true; await env.nodes.get('aiRecordReviewed').emit('change'); };

test('AI organization bounds only meeting background and preserves the complete long outline and transcript', async () => {
  const actualAI = require('../ai-polish.js');
  const env = await started(undefined, { organize: async input => { actualAI.normalizeOrganizeRequest(input); return organizedFixture(input); } });
  const outline = '壹、' + '背景資料'.repeat(1000), transcript = '主席：決議：由秘書處彙整問卷。\n' + '委員：請保留這一段完整逐字稿。\n'.repeat(500);
  nextProject(env, { outline, transcript, chair: '王'.repeat(2200), meetingName: '長背景測試' });
  await env.api.startRecordAI(false);
  assert.equal(env.calls.organize.length, 1); assert.ok(env.calls.organize[0].context.length <= 1900);
  assert.equal(env.calls.organize[0].text, transcript); assert.equal(env.api.state.transcript, transcript); assert.equal(env.api.state.outline, outline); assert.equal(env.api.state.chair.length, 2200);
  assert.equal(env.api.state.aiRecordDraft.sourceTranscript, transcript); assert.ok(env.api.state.aiRecordDraft.context.includes(outline));
  assert.equal(env.nodes.get('aiRecordPreview').hidden, false);
});

test('retry failure preserves the earlier usable draft, original minutes and tracked decisions', async () => {
  let count = 0;
  const env = await started(undefined, { organize: async input => { if (++count > 1) throw Error('MODEL_NETWORK_FAILURE'); return organizedFixture(input); } });
  nextProject(env, { transcript: '主席：決議：由秘書處彙整問卷。', minutesText: '現有紀錄', resolutions: [{ id: 'tracked-safe', text: '保留追蹤案', previousMeetingReference: 'SC-OLD-001', owner: '秘書處', origin: 'auto', status: 'confirmed' }] });
  await env.api.startRecordAI(false); const before = plain(env.api.state.aiRecordDraft);
  await env.api.startRecordAI(false);
  assert.deepEqual(plain(env.api.state.aiRecordDraft), before); assert.equal(env.nodes.get('aiRecordPreview').hidden, false); assert.equal(env.nodes.get('viewAIRecord').hidden, false);
  assert.match(env.nodes.get('organizeStatus').textContent, /MODEL_NETWORK_FAILURE.*上一份草稿/);
  assert.equal(env.api.state.minutesText, '現有紀錄'); assert.equal(env.api.state.resolutions[0].previousMeetingReference, 'SC-OLD-001'); assert.equal(env.nodes.get('aiRecordReviewed').checked, false);
  await reviewRecord(env); assert.equal(env.nodes.get('applyAIRecord').disabled, false);
});

test('canceling a retry restores access to the prior draft without losing an editable copy', async () => {
  let count = 0;
  const env = await started(undefined, { organize: async (input, { signal }) => {
    if (++count === 1) return organizedFixture(input);
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(Error('stopped'), { name: 'AbortError' }))));
  } });
  nextProject(env, { transcript: '主席：決議：由秘書處彙整問卷。' }); await env.api.startRecordAI(false);
  env.nodes.get('aiRecordText').value += '\n貳、人工補充'; await env.nodes.get('aiRecordText').emit('input');
  const previous = env.api.state.aiRecordDraft.minutesText, running = env.api.startRecordAI(false);
  assert.equal(env.nodes.get('aiRecordText').readOnly, true); await env.nodes.get('cancelOrganize').emit('click'); await running;
  assert.equal(env.api.state.aiRecordDraft.minutesText, previous); assert.equal(env.nodes.get('aiRecordText').readOnly, false); assert.equal(env.nodes.get('aiRecordPreview').hidden, false); assert.match(env.nodes.get('organizeStatus').textContent, /上一份草稿仍保留/);
});

for (const aiCompleted of [true, false]) {
  test('partial ' + (aiCompleted ? 'AI' : 'source-only') + ' drafts remain reviewable with honest status, preserved quality fields and explicit application', async () => {
    const env = await started(undefined, { organize: async input => ({ ...organizedFixture(input), partial: true, degraded: true, aiCompleted, failedChunks: 1, fallbackChunks: 2, rejectedItems: 3, unprocessedSources: 2, sourceCandidatesAdded: 1, aiSummaryCount: aiCompleted ? 1 : 0, warning: '原句完整保留，仍需人工整理。' }) });
    nextProject(env, { transcript: '主席：決議：由秘書處彙整問卷。', minutesText: '原有紀錄' }); await env.api.startRecordAI(false);
    const draft = env.api.state.aiRecordDraft; assert.equal(draft.aiCompleted, aiCompleted); assert.equal(draft.partial, true); assert.equal(draft.rejectedItems, 3);
    assert.equal(env.nodes.get('aiRecordPreview').hidden, false); assert.equal(env.nodes.get('applyAIRecord').disabled, true); assert.equal(env.api.state.minutesText, '原有紀錄');
    assert.match(env.nodes.get('aiRecordQuality').textContent, /原句.*保留/);
    assert.match(env.nodes.get('aiRecordPreviewTitle').textContent, aiCompleted ? /部分 AI 摘要/ : /來源整理草稿，AI 摘要未完成/); assert.doesNotMatch(env.nodes.get('organizeStatus').textContent, /AI 已完成/);
    const backup = env.api.snapshot(true); backup.aiRecordDraft.resolutions[0].text = '外部修改'; assert.notEqual(draft.resolutions[0].text, '外部修改');
    const restored = await started(env.api.snapshot(true)); assert.equal(restored.api.state.aiRecordDraft.aiCompleted, aiCompleted); assert.equal(restored.api.state.aiRecordDraft.failedChunks, 1); assert.equal(restored.api.state.aiRecordDraft.fallbackChunks, 2); assert.equal(restored.api.state.aiRecordDraft.sourceCandidatesAdded, 1);
    await reviewRecord(restored); assert.equal(restored.nodes.get('applyAIRecord').disabled, false); await restored.api.applyRecordAI();
    assert.match(restored.api.state.minutesText, /由秘書處彙整問卷/); assert.equal(restored.api.state.transcript, '主席：決議：由秘書處彙整問卷。'); assert.equal(restored.api.state.aiRecordDraft, null);
  });
}

test('human-edited AI decisions align to the applied minutes and cite the edited record rather than obsolete transcript evidence', async () => {
  const env = await started(undefined, { organize: async input => organizedFixture(input) });
  nextProject(env, { transcript: '主席：決議：由秘書處彙整問卷。', resolutions: [{ id: 'retained-tracked', text: '不同的持續追蹤案', previousMeetingReference: 'SC-OLD-002', owner: '程序委員會', origin: 'auto', status: 'in-progress' }, { id: 'retained-manual', text: '原有人工決議', origin: 'manual', status: 'confirmed' }] });
  await env.api.startRecordAI(false);
  env.nodes.get('aiRecordText').value = '壹、提案討論\n  一、決議：改由學權小組辦理。'; await env.nodes.get('aiRecordText').emit('input');
  assert.match(env.nodes.get('aiRecordDecisions').innerHTML, /改由學權小組辦理/); assert.match(env.nodes.get('aiRecordDecisions').innerHTML, /目前紀錄草稿/); assert.doesNotMatch(env.nodes.get('aiRecordDecisions').innerHTML, /逐字稿第 1 行|由秘書處彙整問卷/);
  await reviewRecord(env); await env.api.applyRecordAI();
  const edited = env.api.state.resolutions.find(item => item.text === '改由學權小組辦理。');
  assert.ok(edited); assert.equal(edited.origin, 'manual'); assert.equal(edited.sourceKind, 'minutes'); assert.match(edited.sourceText, /改由學權小組辦理/); assert.doesNotMatch(edited.sourceText, /由秘書處/);
  assert.ok(!env.api.state.resolutions.some(item => item.text === '由秘書處彙整問卷。'));
  assert.equal(env.api.state.resolutions.find(item => item.id === 'retained-tracked').previousMeetingReference, 'SC-OLD-002'); assert.equal(env.api.state.resolutions.find(item => item.id === 'retained-manual').status, 'confirmed');
});

test('deleting a candidate from the editable AI minutes does not silently reapply its old text', async () => {
  const env = await started(undefined, { organize: async input => organizedFixture(input) }); nextProject(env, { transcript: '主席：決議：由秘書處彙整問卷。' }); await env.api.startRecordAI(false);
  env.nodes.get('aiRecordText').value = '壹、討論摘要\n  一、僅保留討論內容。'; await env.nodes.get('aiRecordText').emit('input');
  assert.doesNotMatch(env.nodes.get('aiRecordDecisions').innerHTML, /候選決議 1/); await reviewRecord(env); await env.api.applyRecordAI();
  assert.deepEqual(plain(env.api.state.resolutions), []); assert.match(env.api.state.minutesText, /僅保留討論/);
});

test('metadata-only changes offer a fresh human review of the saved draft without rerunning AI', async () => {
  const env = await started(undefined, { organize: async input => organizedFixture(input) }); nextProject(env, { transcript: '主席：決議：由秘書處彙整問卷。' }); await env.api.startRecordAI(false); await reviewRecord(env);
  await setField(env, 'meetingName', '補填會議名稱'); assert.equal(env.nodes.get('applyAIRecord').disabled, true); assert.equal(env.nodes.get('recheckAIRecord').hidden, false);
  await env.nodes.get('recheckAIRecord').emit('click');
  assert.equal(env.api.state.aiRecordDraft.contextRebased, true); assert.equal(env.nodes.get('aiRecordReviewed').checked, false); assert.equal(env.nodes.get('applyAIRecord').disabled, true); assert.equal(env.calls.organize.length, 1);
  await reviewRecord(env); assert.equal(env.nodes.get('applyAIRecord').disabled, false);
  await env.api.applyRecordAI(); assert.equal(env.api.state.meetingName, '補填會議名稱'); assert.match(env.api.state.minutesText, /由秘書處彙整問卷/);
});

test('changed transcript or current minutes retain the old preview but cannot use metadata-only rechecking', async () => {
  const env = await started(undefined, { organize: async input => organizedFixture(input) }); nextProject(env, { transcript: '主席：決議：由秘書處彙整問卷。' }); await env.api.startRecordAI(false);
  await setField(env, 'minutesText', '更新後的現有紀錄');
  assert.ok(env.api.state.aiRecordDraft); assert.equal(env.nodes.get('recheckAIRecord').hidden, true); assert.equal(env.nodes.get('applyAIRecord').disabled, true); assert.match(env.nodes.get('aiRecordValidity').textContent, /先複製.*重新整理/);
  await env.nodes.get('recheckAIRecord').emit('click'); await reviewRecord(env); await env.api.applyRecordAI(); assert.equal(env.api.state.minutesText, '更新後的現有紀錄');
});

test('completed organization points to the preview only while the user remains in the record view', async () => {
  let finish;
  const env = await started(undefined, { organize: input => new Promise(resolve => { finish = () => resolve(organizedFixture(input)); }) }); nextProject(env, { transcript: '主席：決議：由秘書處彙整問卷。' });
  env.api.switchView('record'); const pending = env.api.startRecordAI(false); env.api.switchView('details'); finish(); await pending;
  assert.equal(env.nodes.get('aiRecordPreview').scrolled || 0, 0); assert.equal(env.nodes.get('breadcrumbView').textContent, '會議資料');
  env.api.switchView('record'); await env.nodes.get('viewAIRecord').emit('click'); assert.equal(env.nodes.get('aiRecordPreview').scrolled, 1); assert.equal(env.nodes.get('aiRecordPreviewTitle').focused, 1);
  const second = env.api.startRecordAI(false); finish(); await second; assert.equal(env.nodes.get('aiRecordPreview').scrolled, 2); assert.equal(env.nodes.get('aiRecordReviewed').checked, false);
});

test('ASR completion with automatic organization off refreshes stale-preview validity and keeps the old draft', async () => {
  const env = await started(undefined, { transcribe: async () => ({ text: '新的錄音逐字稿', chunks: [] }), organize: async input => organizedFixture(input) });
  nextProject(env, { transcript: '主席：決議：由秘書處彙整問卷。', autoOrganize: false }); await env.api.startRecordAI(false); await reviewRecord(env); assert.equal(env.nodes.get('applyAIRecord').disabled, false);
  const previous = env.api.state.aiRecordDraft.minutesText;
  await env.nodes.get('mediaFile').emit('change', { target: { files: [new File(['fake-audio'], 'new-test.wav', { type: 'audio/wav' })] } }); await env.nodes.get('startTranscription').emit('click');
  assert.equal(env.calls.organize.length, 1); assert.equal(env.api.state.aiRecordDraft.minutesText, previous); assert.equal(env.nodes.get('applyAIRecord').disabled, true); assert.equal(env.nodes.get('recheckAIRecord').hidden, true); assert.match(env.nodes.get('aiRecordValidity').textContent, /逐字稿.*已變更/);
});

test('the real AI record renderer keeps unprocessed quotes out of applied candidates while retaining verified transcript evidence', async () => {
  const AI = require('../ai-polish.js'), source = '主席：決議：由秘書處彙整問卷。\n主席：決議：這是未核對的歷史引述。';
  const result = {
    minutesText: AI.renderOrganized([{ kind: 'resolution', text: source.split('\n')[0], sourceId: 's1', sourceLine: 1, sourceText: source.split('\n')[0] }, { kind: 'pending', text: source.split('\n')[1], sourceId: 's2', sourceLine: 2, sourceText: source.split('\n')[1], unprocessed: true }]),
    resolutions: [{ text: source.split('\n')[0], sourceLine: 1, sourceText: source.split('\n')[0] }], partial: true, aiCompleted: false, truncated: false
  };
  const env = await started(undefined, { organize: async () => result }); nextProject(env, { transcript: source }); await env.api.startRecordAI(false);
  assert.match(env.nodes.get('aiRecordText').value, /AI 未整理的原文/); assert.match(env.nodes.get('aiRecordText').value, /歷史引述/);
  assert.doesNotMatch(env.nodes.get('aiRecordDecisions').innerHTML, /歷史引述/); assert.match(env.nodes.get('aiRecordDecisions').innerHTML, /逐字稿第 1 行/);
  await reviewRecord(env); await env.api.applyRecordAI();
  assert.equal(env.api.state.resolutions.length, 1); assert.equal(env.api.state.resolutions[0].text, '由秘書處彙整問卷。'); assert.equal(env.api.state.resolutions[0].sourceKind, 'transcript'); assert.equal(env.api.state.resolutions[0].sourceText, source.split('\n')[0]);
});

test('unverified historical quotes already present in generated discussion cannot become manual decisions, even after an unrelated edit', async () => {
  const AI = require('../ai-polish.js'), current = '主席：決議：由秘書處彙整問卷。', history = '紀錄乙：上次決議：由行政組清點桌椅，目前待補件。';
  const result = {
    minutesText: AI.renderOrganized([{ kind: 'report', text: history, sourceId: 's2' }, { kind: 'resolution', text: current, sourceId: 's1' }]),
    resolutions: [{ text: current, sourceLine: 1, sourceText: current }], truncated: false
  };
  const env = await started(undefined, { organize: async () => result }); nextProject(env, { transcript: current + '\n' + history }); await env.api.startRecordAI(false);
  assert.doesNotMatch(env.nodes.get('aiRecordDecisions').innerHTML, /清點桌椅/);
  env.nodes.get('aiRecordText').value += '\n伍、人工補充\n一、僅補上報告說明。'; await env.nodes.get('aiRecordText').emit('input');
  assert.doesNotMatch(env.nodes.get('aiRecordDecisions').innerHTML, /清點桌椅/);
  const restored = await started(env.api.snapshot(true)); assert.equal(restored.api.state.aiRecordDraft.originalGeneratedMinutes, result.minutesText);
  await reviewRecord(restored); await restored.api.applyRecordAI();
  assert.equal(restored.api.state.resolutions.length, 1); assert.equal(restored.api.state.resolutions[0].text, '由秘書處彙整問卷。'); assert.match(restored.api.state.minutesText, /清點桌椅/);
  const legacy = env.api.snapshot(true); delete legacy.aiRecordDraft.originalGeneratedMinutes;
  const oldProject = await started(legacy); assert.equal(oldProject.api.state.aiRecordDraft.originalGeneratedMinutes, legacy.aiRecordDraft.minutesText);
  oldProject.nodes.get('aiRecordText').value += '\n陸、其他補充'; await oldProject.nodes.get('aiRecordText').emit('input');
  assert.doesNotMatch(oldProject.nodes.get('aiRecordDecisions').innerHTML, /清點桌椅/); await reviewRecord(oldProject); await oldProject.api.applyRecordAI();
  assert.equal(oldProject.api.state.resolutions.length, 1); assert.equal(oldProject.api.state.resolutions[0].sourceKind, 'transcript'); assert.match(oldProject.api.state.minutesText, /清點桌椅/);
});

test('atomic follow-up source candidates survive AI marker rendering, backup and reviewed application without inventing final adoption', async () => {
  const AI = require('../ai-polish.js');
  const sources = ['會議結論與後續處理：本案持續列管；由甲組整理資料。', '後續處理：維持列管，待提供期程後確認。'];
  const transcript = ['紀錄：以下為本次討論。', sources[0], '主持人：請依實際辦理情形更新。', sources[1]].join('\n');
  const entries = sources.map((text, index) => ({ kind: 'resolution', text, sourceId: 'atomic-' + index, sourceLine: index === 0 ? 2 : 4, sourceText: text }));
  const result = { minutesText: AI.renderOrganized(entries), resolutions: entries.map(({ text, sourceLine, sourceText }) => ({ text, sourceLine, sourceText })), truncated: false, aiCompleted: true, partial: false };
  const env = await started(undefined, { organize: async input => { assert.equal(input.text, transcript); return result; } });
  nextProject(env, { transcript }); await env.api.startRecordAI(false);
  assert.match(env.nodes.get('aiRecordDecisions').innerHTML, /逐字稿第 2 行/); assert.match(env.nodes.get('aiRecordDecisions').innerHTML, /逐字稿第 4 行/);
  for (const text of sources) assert.ok(env.nodes.get('aiRecordDecisions').innerHTML.includes(text), 'The complete physical-line source must remain a whitelisted candidate');
  const backup = env.api.snapshot(true), restored = await started(backup);
  assert.deepEqual(plain(restored.api.state.aiRecordDraft.resolutions.map(item => item.sourceText)), sources);
  assert.equal(restored.nodes.get('aiRecordReviewed').checked, false); assert.equal(restored.nodes.get('applyAIRecord').disabled, true);
  await reviewRecord(restored); await restored.api.applyRecordAI();
  assert.deepEqual(plain(restored.api.state.resolutions.map(item => item.text)), sources); assert.deepEqual(plain(restored.api.state.resolutions.map(item => item.sourceLine)), [2, 4]);
  assert.deepEqual(plain(restored.api.state.resolutions.map(item => item.sourceText)), sources);
  assert.ok(restored.api.state.resolutions.every(item => item.sourceKind === 'transcript' && item.origin === 'auto' && item.status === 'pending' && item.outcome === 'pending'));
  assert.doesNotMatch(restored.api.state.minutesText, /照案通過|修正後通過|最終通過/); assert.equal(restored.api.state.transcript, transcript);
  const finalBackup = restored.api.snapshot(true); assert.deepEqual(plain(finalBackup.resolutions.map(item => item.sourceText)), sources);
});

