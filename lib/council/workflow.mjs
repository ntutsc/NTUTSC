export const TYPES = {
 file:{name:'文件簽核',short:'文件',steps:[]},
 formation:{name:'成會單',short:'成會',steps:['procedure','speaker']},proposal:{name:'提案單',short:'提案',steps:['procedure','speaker']},notice:{name:'會議通知',short:'通知',steps:['procedure','speaker']},attendance:{name:'會議簽到表',short:'簽到',steps:['secretary','speaker']},minutes:{name:'會議紀錄',short:'紀錄',steps:['secretary','speaker']},resolution:{name:'決議單',short:'決議',steps:['procedure','speaker']},official:{name:'一般簽呈',short:'簽呈',steps:['secretary','speaker']}
};
export const ROLES={admin:'系統管理員',secretary:'秘書長／文書',procedure:'程序主委',speaker:'議長',member:'議員／承辦'};
export const STATUS={draft:'草稿',review:'簽核中',returned:'退回補正',approved:'已核定',archived:'已歸檔'};
export function ensure(ok,message,status=400){if(!ok){const e=new Error(message);e.status=status;throw e;}}
export function textValue(x,max=5000){return typeof x==='string'?x.trim().slice(0,max):'';}
export function canonical(v){if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';return JSON.stringify(v);}
export async function hash(v){const b=new TextEncoder().encode(typeof v==='string'?v:canonical(v));return [...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');}
export function memberOf(w,id){return w.members.find(m=>m.id===id&&m.active);}
export function hasRole(m,role){return !!m?.roles.includes(role);}
export function needAdmin(m){ensure(hasRole(m,'admin'),'只有系統管理員可以處理此項設定。',403);}
export function canRead(d,m){return hasRole(m,'admin')||hasRole(m,'secretary')||d.owner===m.id||d.payload.route.some(x=>x.id===m.id)||d.payload.recipients.includes(m.id)||d.payload.participants.includes(m.id);}
export function requireConsent(m){ensure(m?.consent,'請先在「我的電子簽署」同意電子處理；也可以選擇紙本作業。',403);}
export async function logEvent(d,m,action,details={},time=new Date().toISOString()){
 const e={id:crypto.randomUUID(),time,actor:m.id,name:m.name,action,version:d.version,payloadHash:d.payloadHash,details,previous:d.events.at(-1)?.hash||'0'.repeat(64)};e.hash=await hash(e);d.events.push(e);d.updatedAt=time;
}
export async function verifyDocument(d){
 let prev='0'.repeat(64);for(const e of d.events){const {hash:stored,...raw}=e;if(raw.previous!==prev||await hash(raw)!==stored)return false;prev=stored;}
 if(await hash(d.payload)!==d.payloadHash)return false;
 const signed=(a,v,h)=>a.version===v&&a.payloadHash===h&&d.events.some(e=>e.action==='本人核章'&&canonical(e.details.signature)===canonical(a));
 for(const v of d.versions){if(await hash(v.payload)!==v.hash||!v.approvals.every(a=>signed(a,v.version,v.hash)))return false;}
 return d.approvals.every(a=>signed(a,d.version,d.payloadHash));
}
export function cleanPayload(input,w,m){
 ensure(TYPES[input.type],'請選擇文件類型。');const type=input.type;
 const file=type==='file';if(file)ensure(Array.isArray(input.route)&&input.route.length>=1&&input.route.length<=6,'請選擇 1 至 6 位簽核人。');
 const route=file?input.route.map(x=>{const s=memberOf(w,x.id);ensure(s,'簽核人不存在或已停用。');return {id:s.id,role:'file-signer',name:s.name};}):TYPES[type].steps.map((role,i)=>{const id=input.route?.[i]?.id,s=memberOf(w,id);ensure(s&&hasRole(s,role),`請指定具有「${ROLES[role]}」權限的簽核人。`);return {id,role,name:s.name};});
 ensure(new Set(route.map(x=>x.id)).size===route.length,'覆核與決行須由不同帳號辦理。');
 const recipients=[...new Set(input.recipients||[])],participants=[...new Set(input.participants||[])];ensure([...recipients,...participants].every(id=>memberOf(w,id)),'收文者或出席名單含停用或未知成員。');
 const p={type,title:textValue(input.title,160),meeting:textValue(input.meeting,160),meetingTime:textValue(input.meetingTime,40),location:textValue(input.location,160),chair:textValue(input.chair,80),recorder:textValue(input.recorder,80),body:textValue(input.body,50000),priority:['normal','urgent'].includes(input.priority)?input.priority:'normal',due:textValue(input.due,40),meetingNo:textValue(input.meetingNo,80),agendaProof:textValue(input.agendaProof,300),route,recipients,participants,attachments:[]};
 if(file){p.documentDate=textValue(input.documentDate,10);ensure(!p.documentDate||validDate(p.documentDate),'文件日期格式不正確。');p.sourceKind=textValue(input.sourceKind,30);}
 if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(p.meetingTime))p.meetingTime+='+08:00';
 ensure(p.title&&(file||p.body),'請填寫主旨與文件內容。');ensure(file||type==='official'||(p.meeting&&p.meetingTime&&p.location),'會議文件須填寫會議名稱、時間及地點。');ensure(!p.meetingTime||Number.isFinite(Date.parse(p.meetingTime)),'會議日期格式不正確。');if(type==='attendance')ensure(participants.length,'簽到表須指定本人簽到名單。');return p;
}
export function validDate(value){if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(value+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;}
export function cleanSeal(input,d){
 ensure(input&&typeof input.png==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(input.png)&&input.png.length<90000,'請產生或上傳電子印章（PNG）。');
 const binary=atob(input.png.split(',')[1]);ensure(binary.startsWith('\x89PNG\r\n\x1a\n')&&binary.length>40,'電子印章圖片無效。');
 const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0)),view=new DataView(bytes.buffer),width=view.getUint32(16),height=view.getUint32(20);ensure(width>0&&height>0&&width<=2000&&height<=2000,'印章尺寸過大。');
 const printedDate=textValue(input.printedDate,10);ensure(!printedDate||validDate(printedDate),'核章日期格式不正確。');
 const attachment=d.payload.attachments.find(f=>f.key===input.attachmentKey);ensure(attachment,'請指定本版本中的文件。');
 const page=Number(input.page),x=Number(input.x),y=Number(input.y),w=Number(input.width),h=Number(input.height);
 ensure(Number.isInteger(page)&&page>=1&&page<=10000&&[x,y,w,h].every(Number.isFinite)&&x>=0&&y>=0&&w>=0.025&&h>=0.01&&w<=0.6&&h<=0.6&&x+w<=1.000001&&y+h<=1.000001,'請將印章完整放在頁面內。');
 return {png:input.png,printedDate,attachmentKey:attachment.key,attachmentHash:attachment.hash,page,x,y,width:w,height:h};
}
export async function createDocument(input,w,m){const p=cleanPayload(input,w,m),now=new Date().toISOString();const d={id:crypto.randomUUID(),number:null,owner:m.id,ownerName:m.name,version:1,mode:'hybrid',policy:null,status:'draft',payload:p,payloadHash:await hash(p),approvals:[],attendance:[],receipts:[],versions:[],events:[],paper:null,recognition:null,createdAt:now,updatedAt:now};await logEvent(d,m,'建立草稿');return d;}
export async function transition(original,action,input,w,m){
 const d=structuredClone(original);ensure(canRead(d,m),'你無權存取這份文件。',403);const owner=d.owner===m.id,secretary=hasRole(m,'secretary');
 if(action==='edit'){
  ensure(owner&&['draft','returned'].includes(d.status),'僅承辦人可編輯草稿或補正稿。',403);d.versions.push({version:d.version,payload:d.payload,hash:d.payloadHash,approvals:d.approvals,attendance:d.attendance,receipts:d.receipts});const p=cleanPayload(input,w,m);p.attachments=d.payload.attachments;d.payload=p;d.payloadHash=await hash(p);d.version++;d.approvals=[];d.attendance=[];d.receipts=[];d.status='draft';d.paper=null;d.recognition=null;await logEvent(d,m,'建立修訂版本',{reason:textValue(input.reason,300)});
 }else if(action==='submit'){
  ensure(owner&&d.status==='draft','退回文件須先編輯建立新版本，才能重新送審。',403);requireConsent(m);const file=d.payload.type==='file';if(file)ensure(d.payload.attachments.length,'請先加入要簽核的文件。');ensure(d.payload.route.every(s=>{const a=memberOf(w,s.id);return a&&(file||(hasRole(a,s.role)&&a.consent));}),'簽核人須仍有效並具所需權限。');d.mode=w.policy.mode;d.policy=structuredClone(w.policy);
  if(d.mode==='electronic'){ensure(w.policy.authority&&w.policy.paperChange&&w.policy.confirmed,'請先完成純電子採行依據。');ensure(d.payload.recipients.every(id=>memberOf(w,id)?.consent),'仍有收文者選擇紙本，請改用紙電並行。');}d.status='review';d.approvals=[];d.attendance=[];d.recognition=null;await logEvent(d,m,'送出簽核',{mode:d.mode,policy:d.policy});
 }else if(action==='approve'||action==='return'){
  ensure(d.status==='review','文件目前不在簽核中。',409);const step=d.payload.route[d.approvals.length];ensure(step?.id===m.id&&(d.payload.type==='file'||hasRole(m,step.role)),'目前尚未輪到你，或你的簽核權限已異動。',403);requireConsent(m);
  if(action==='return'){ensure(textValue(input.comment,2000),'請填寫退回原因。');d.status='returned';await logEvent(d,m,'退回補正',{comment:textValue(input.comment,2000)});}else{
   ensure(input.signature===m.name&&input.confirm===true,'請確認本人姓名、已閱讀此版本，並以本人身分蓋章。');const sig={actor:m.id,name:m.name,role:step.role,version:d.version,payloadHash:d.payloadHash,time:new Date().toISOString(),comment:textValue(input.comment,2000),intent:'本人已閱讀並同意簽署此版本',method:'平台帳號身分＋明確簽署意思表示（非憑證式數位簽章）'};
   if(d.payload.type==='file'){sig.seal=cleanSeal(input.seal,d);sig.seal.sha256=await hash(sig.seal.png);sig.method='本人登入確認＋電子印章圖片＋文件版本及附件雜湊';}
   d.approvals.push(sig);if(d.approvals.length===d.payload.route.length)d.status='approved';await logEvent(d,m,'本人核章',{signature:sig});
  }
 }else if(action==='attend'){
  ensure(d.payload.type==='attendance'&&d.status==='approved','只有已核定的簽到表可辦理簽到。');ensure(d.payload.participants.includes(m.id),'你不在這份簽到表的名單。',403);requireConsent(m);ensure(!d.attendance.some(x=>x.actor===m.id),'你已完成本人簽到。',409);const delta=Date.now()-Date.parse(d.payload.meetingTime);ensure(delta>=-3600000&&delta<=43200000,'本人簽到開放於開會前一小時至開會後十二小時；補登請採紙本憑據。');ensure(input.signature===m.name&&input.confirm===true,'請輸入本人姓名，並確認目前親自出席。');const e={actor:m.id,name:m.name,time:new Date().toISOString(),version:d.version,payloadHash:d.payloadHash};d.attendance.push(e);await logEvent(d,m,'本人出席簽到',e);
 }else if(action==='receipt'){
  ensure(['approved','archived'].includes(d.status)&&d.payload.recipients.includes(m.id),'只有指定收文者可確認收文。',403);requireConsent(m);ensure(!d.receipts.some(x=>x.actor===m.id),'此版本已確認收文。',409);const e={actor:m.id,name:m.name,time:new Date().toISOString(),version:d.version,payloadHash:d.payloadHash};d.receipts.push(e);await logEvent(d,m,'本人確認收文',e);
 }else if(action==='paper'){
  ensure((owner||secretary)&&d.status!=='archived','承辦或文書人員才可登錄紙本。',403);ensure(textValue(input.reference,500),'請填寫紙本存放位置或收件紀錄。');d.paper={reference:textValue(input.reference,500),actor:m.id,name:m.name,time:new Date().toISOString(),version:d.version,payloadHash:d.payloadHash};await logEvent(d,m,'登錄紙本核章／送達',d.paper);
 }else if(action==='recognize'){
  ensure(d.payload.type==='minutes'&&d.status==='approved'&&(secretary||hasRole(m,'speaker')),'只有秘書長或議長可登錄議事錄認可。',403);ensure(textValue(input.reference,500)&&input.confirm===true,'請填寫下次會議認可的會議字號與議案／頁次，並確認已完成認可。');d.recognition={reference:textValue(input.reference,500),actor:m.id,name:m.name,time:new Date().toISOString(),version:d.version,payloadHash:d.payloadHash};await logEvent(d,m,'登錄下次會議認可',d.recognition);
 }else if(action==='archive'){
  ensure((secretary||owner)&&d.status==='approved','只有承辦或文書人員可歸檔已核定文件。',403);if(d.mode==='hybrid')ensure(d.paper,'紙電並行文件須先登錄紙本核章／送達憑據。');if(d.payload.type==='minutes')ensure(d.recognition,'會議紀錄須先登錄下次會議認可依據。');if(d.payload.type==='attendance')ensure(d.attendance.length===d.payload.participants.length||d.paper,'尚有人未完成本人簽到，請保留紙本出缺席憑據。');d.status='archived';await logEvent(d,m,'完成歸檔');
 }else ensure(false,'不支援的操作。');ensure(new TextEncoder().encode(JSON.stringify(d)).length<1400000,'此文件歷程已達保存上限，請先匯出並另立續案。',413);return d;
}
