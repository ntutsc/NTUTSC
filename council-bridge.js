(function (root, factory) {
  const api = factory(root, typeof module === 'object' && module.exports ? require('./core.js') : root.MeetingCore);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MeetingCouncilBridge = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, Core) {
  'use strict';
  const KINDS = Object.freeze({notice:{type:'notice',label:'會議通知'},signin:{type:'attendance',label:'會議簽到'},establishment:{type:'formation',label:'成會單'},proposal:{type:'proposal',label:'提案單'},resolutions:{type:'resolution',label:'決議單'},minutes:{type:'minutes',label:'會議記錄'}});
  const DATABASE = 'council-meeting-transfers-v1', STORE = 'transfers';
  const text = value => typeof value === 'string' ? value.trim() : '';
  const fail = message => { throw Error(message); };
  const validId = id => typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id);
  function bodyOf(data, kind) {
    const parts=[];
    const add=(label,value)=>{if(text(value))parts.push(label+'\n'+text(value));};
    add('會議事由',data.reason);
    if(kind==='establishment'||kind==='notice')add('會議大綱',data.outline);
    if(kind==='proposal'||kind==='resolutions'){add('主旨',data.subject);add('說明',data.explanation);add('討論資料',data.discussion);add('辦法',data.proposalMethod);}
    if(kind==='minutes')add('會議紀錄',data.minutesBody||data.minutesText);
    if(kind==='resolutions')add('決議', (data.resolutions||[]).map((r,index)=>text(r.text)?(index+1)+'. '+text(r.text)+(text(r.previousMeetingReference)?'\n上次會議字號：'+text(r.previousMeetingReference):''):'').filter(Boolean).join('\n\n'));
    if(['notice','signin','minutes'].includes(kind)){add('出席人員',data.attendees);add('列席人員',data.observers);add('副本人員',data.copyRecipients);}
    if(kind==='signin')parts.push('實際出席由本人登入簽到；受邀名單不代表已出席。');
    if(kind==='minutes'||kind==='resolutions')parts.push('本稿由會議工作室帶入，請核對逐字稿、表決與正式決議。');
    if(!parts.length)parts.push('請依原公版 Word 附件核對並補入本次文件內容。');
    return parts.join('\n\n');
  }
  function toDraft(data,kind) {
    if(!KINDS[kind])fail('請選擇六寶文件類型。');
    const parsed=Core.parseMeetingDateTime(text(data.date),text(data.time),data.calendar||'auto');
    if(!text(data.meetingName))fail('請先填寫會議名稱，再帶入簽核。');
    const pad=n=>String(n).padStart(2,'0');
    const draft={type:KINDS[kind].type,title:text(data.meetingName)+'｜'+KINDS[kind].label,meeting:text(data.meetingName),meetingNo:text(data.reference),meetingTime:parsed.valid?parsed.year+'-'+pad(parsed.month)+'-'+pad(parsed.day)+'T'+parsed.time24:'',location:text(data.location),chair:text(data.chair),recorder:text(data.recorder),body:bodyOf(data,kind),agendaProof:'',priority:['急件','速件','最速件'].includes(data.priority)?'urgent':'normal',due:'',route:[],recipients:[],participants:[]};
    for(const [key,max]of Object.entries({title:160,meeting:160,meetingNo:80,location:160,chair:80,recorder:80,body:50000}))if(draft[key].length>max)fail('帶入公文的「'+({title:'主旨',meeting:'會議名稱',meetingNo:'字號',location:'地點',chair:'主席',recorder:'紀錄人',body:'文件內容'})[key]+'」過長，請先調整；原稿不會被截短。');
    return draft;
  }
  function storage(mode, action) {
    return new Promise((resolve,reject)=>{
      if(!root.indexedDB)return reject(Error('此瀏覽器無法暫存簽核草稿，請先備份專案並改用新版瀏覽器。'));
      const opening=root.indexedDB.open(DATABASE,1);
      opening.onupgradeneeded=()=>opening.result.createObjectStore(STORE,{keyPath:'id'});
      opening.onerror=()=>reject(Error('無法開啟簽核草稿暫存區。'));
      opening.onsuccess=()=>{const db=opening.result,tx=db.transaction(STORE,mode);let request;try{request=action(tx.objectStore(STORE));}catch(error){db.close();reject(error);return;}tx.oncomplete=()=>{db.close();resolve(request.result);};tx.onabort=tx.onerror=()=>{db.close();reject(Error('簽核草稿暫存失敗，原會議資料仍保留。'));};};
    });
  }
  const put=packet=>storage('readwrite',store=>store.put(packet));
  const get=async id=>{if(!validId(id))fail('會議草稿連結無效。');return storage('readonly',store=>store.get(id));};
  const remove=id=>storage('readwrite',store=>store.delete(id));
  const fingerprint=async blob=>Array.from(new Uint8Array(await root.crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
  async function stage(data,kind,options={}) {
    const all=kind==='all',keys=all?Object.keys(KINDS):[kind],base=toDraft(data,all?'notice':kind),draft={...base,type:'file',sourceKind:all?'all':KINDS[kind].type,title:text(data.meetingName)+'｜'+(all?'會議六寶':KINDS[kind].label),documentDate:''},generate=options.generate||((k,d)=>root.MeetingNativeDocx.generate(k,d)),convert=options.convert||((blob,name)=>root.MeetingPDFFonts.convert(blob,name));
    const originals=(data.attachments||[]).filter(item=>item.selectedForMail!==false);
    if(originals.length>11)fail('每份簽核最多 12 個檔案（含六寶 PDF），請先調整會議附件。');
    const files=[];
    const add=async(name,blob)=>{if(!(blob instanceof root.Blob)||!blob.size||blob.size>10*1024*1024)fail('附件原檔遺失、為空或超過公文單檔 10 MB 限制：'+name);if(typeof name!=='string'||!name||name.length>500||/[\r\n/\\\u0000]/.test(name))fail('附件名稱不適合帶入公文，請確認原檔。');files.push({name,blob,sha256:await fingerprint(blob)});};
    const stem=[text(data.reference),text(data.meetingName),all?'會議六寶':KINDS[kind].label].filter(Boolean).join('_').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_'),pdfs=[];
    for(const key of keys){options.onProgress?.('正在產生 PDF：'+KINDS[key].label);const word=await generate(key,data);pdfs.push(await convert(word,stem+'_'+key+'.docx'));}
    let pdf=pdfs[0];if(all){if(!root.PDFLib)fail('PDF 工具尚未載入，請重新整理。');const merged=await root.PDFLib.PDFDocument.create();for(const item of pdfs){const source=await root.PDFLib.PDFDocument.load(await item.arrayBuffer());for(const page of await merged.copyPages(source,source.getPageIndices()))merged.addPage(page);}pdf=new root.Blob([await merged.save()],{type:'application/pdf'});}
    await add(stem+'.pdf',pdf);
    for(const item of originals)await add(item.name,item.blob);
    if(files.reduce((sum,f)=>sum+f.blob.size,0)>28*1024*1024)fail('簽核附件合計超過 28 MB，請先調整。');
    const packet={id:root.crypto.randomUUID(),schema:'meeting-approval-transfer',version:2,createdAt:new Date().toISOString(),kind,draft,files,docId:null};
    await (options.put||put)(packet);return packet;
  }
  function validate(packet) {
    if(!packet||packet.schema!=='meeting-approval-transfer'||![1,2].includes(packet.version)||!validId(packet.id)||!(KINDS[packet.kind]||packet.version===2&&['all','upload'].includes(packet.kind))||!(packet.version===2?packet.draft?.type==='file':packet.draft?.type===KINDS[packet.kind]?.type)||!Array.isArray(packet.files)||packet.files.length<1||packet.files.length>12)fail('會議草稿資料不完整，請回會議工作室重新準備。');
    if(packet.files.some(f=>!(f.blob instanceof root.Blob)||f.blob.size>10485760||typeof f.name!=='string'||f.name.length>500||/[\r\n/\\\u0000]/.test(f.name)||!/^[a-f0-9]{64}$/.test(f.sha256)))fail('會議附件資料不完整，請回會議工作室重新準備。');
    return packet;
  }
  function mount(bridge) {
    const card=document.createElement('section');card.className='card council-handoff';card.id='councilHandoff';
    card.innerHTML='<div class="card-heading"><span class="section-icon">04</span><div><h2>六寶 PDF，直接送蓋章</h2><p>選文件 → 產生指定字型 PDF → 選簽核人，不用重填公文內容。</p></div><a class="button outline small" href="/approval">上傳其他文件簽核 ↗</a></div><div class="form-grid"><label class="field">準備送簽的文件<select data-council-kind><option value="all">全部六寶（合併為一份 PDF）</option>'+Object.entries(KINDS).map(([key,value])=>'<option value="'+key+'">'+value.label+'</option>').join('')+'</select></label><div class="council-handoff-action"><button type="button" class="button primary" data-council-stage>產生 PDF 並選簽核人 →</button></div></div><p class="field-hint">沿用 PDF 指定字型設定與 Google 版面轉換；也可將已下載的 PDF 直接上傳簽核。勾選的會議附件保留原檔名。先確認文件與簽核人，再由你按送出；此處不會寄信或代替任何人蓋章。</p><p role="status" data-council-status></p>';
    document.getElementById('deliveryCard').before(card);
    card.querySelector('[data-council-stage]').addEventListener('click',async()=>{const button=card.querySelector('[data-council-stage]'),status=card.querySelector('[data-council-status]');try{if(bridge.busy())fail('請先完成目前的轉錄、AI 或寄送工作。');button.disabled=true;status.textContent='正在準備六寶 PDF 與會議附件…';const data=bridge.approvalData?bridge.approvalData():bridge.getDocumentData(),packet=await stage(data,card.querySelector('[data-council-kind]').value,{onProgress:message=>{status.textContent=message;}});root.location.assign('/approval?import='+packet.id);}catch(error){status.textContent=error.message;}finally{button.disabled=false;}});
  }
  return {KINDS,validId,bodyOf,toDraft,stage,validate,put,get,remove,mount};
});
