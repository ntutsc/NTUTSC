import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '../../chatgpt-auth';
import {ensure,textValue,hash,ROLES,memberOf,needAdmin,canRead,createDocument,transition,verifyDocument,logEvent} from '../../../lib/council/workflow.mjs';
import {validatePdfSeal} from '../../../lib/council/pdf-tools.mjs';
import {workspaceAdmins} from '../../../server/workspace-access.mjs';
export const dynamic='force-dynamic';
const db=()=>{if(!env.DB)throw new Error('資料庫尚未連線。');return env.DB;};
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
async function workspaceRow(){const r=await db().prepare('SELECT revision,data FROM workspace WHERE id=?').bind('council').first<{revision:number,data:string}>();return r?{revision:r.revision,data:JSON.parse(r.data)}:null;}
async function saveWorkspace(w:any,rev:number){const r=await db().prepare('UPDATE workspace SET data=?,revision=revision+1 WHERE id=? AND revision=?').bind(JSON.stringify(w),'council',rev).run();ensure(r.meta.changes===1,'設定已更新，請重新載入。',409);}
async function docRow(id:string){const r=await db().prepare('SELECT revision,data FROM documents WHERE id=?').bind(id).first<{revision:number,data:string}>();ensure(r,'找不到文件。',404);return {revision:r!.revision,data:JSON.parse(r!.data)};}
async function context(){const user=await getChatGPTUser();ensure(user,'請先登入。',401);return {user:user!,row:await workspaceRow()};}
function fail(e:any){return reply({error:e.status?e.message:'系統暫時無法完成操作，請稍後重試。'},e.status||500);}
export async function GET(request:Request){try{
 const {user,row}=await context();if(!row)return reply({setup:true,user:{id:user.userId,email:user.email,name:user.displayName}});const w=row.data,m=memberOf(w,user.userId);if(!m){ensure(!new URL(request.url).searchParams.has('id'),'你尚未獲授權讀取議會文件。',403);return reply({pending:true,user:{id:user.userId,email:user.email,name:user.displayName}});}
 const id=new URL(request.url).searchParams.get('id');if(id){const r=await docRow(id);ensure(canRead(r.data,m),'你無權存取這份文件。',403);return reply({doc:{...r.data,revision:r.revision},verified:await verifyDocument(r.data)});}
 const all=await db().prepare('SELECT revision,data FROM documents ORDER BY updated_at DESC LIMIT 500').all<{revision:number,data:string}>();
 const docs=all.results.map(x=>({...JSON.parse(x.data),revision:x.revision})).filter(d=>canRead(d,m));return reply({user:m,workspace:{...w,invitations:m.roles.includes('admin')?w.invitations:[],events:m.roles.includes('admin')?w.events:[]},workspaceRevision:row.revision,docs});
}catch(e){return fail(e);}}
export async function POST(request:Request){try{
 ensure(request.headers.get('origin')===new URL(request.url).origin,'來源驗證失敗，請由系統頁面操作。',403);const contentType=request.headers.get('content-type')||'',{user,row}=await context();
 if(contentType.includes('multipart/form-data')){
  ensure(row,'請先建立議會工作區。');const m=memberOf(row!.data,user.userId);ensure(m,'你尚未獲授權。',403);const form=await request.formData(),id=String(form.get('id')||''),r=await docRow(id),d=r.data;
  ensure(d.owner===m.id&&['draft','returned'].includes(d.status),'僅承辦人可為草稿新增附件。',403);ensure(Number(form.get('revision'))===r.revision,'文件已更新，請重新載入。',409);
  const f=form.get('file');ensure(f instanceof File&&f.size>0&&f.size<=10485760,'附件須大於 0 且小於 10 MB。');const file=f as File;ensure(file.name.length<=500&&!/[\r\n/\\\u0000-\u001f\u007f]/.test(file.name),'附件檔名無效，不會自動改名。');ensure(/\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|png|jpe?g|webp)$/i.test(file.name),'支援 PDF、Word、Excel、簡報、文字及圖片。');ensure(d.payload.attachments.length<12,'每份文件最多 12 個附件。');ensure(env.BUCKET,'附件空間尚未連線。');const bytes=await file.arrayBuffer(),key=`${d.id}/${crypto.randomUUID()}`;await env.BUCKET!.put(key,bytes,{httpMetadata:{contentType:'application/octet-stream'}});
  d.versions.push({version:d.version,payload:structuredClone(d.payload),hash:d.payloadHash,approvals:d.approvals,attendance:d.attendance,receipts:d.receipts});d.payload.attachments.push({key,name:file.name,size:file.size,hash:await hashBytes(bytes)});d.version++;d.payloadHash=await hash(d.payload);d.status='draft';d.approvals=[];d.attendance=[];d.receipts=[];d.paper=null;d.recognition=null;await logEvent(d,m,'新增附件',{name:file.name});
  const result=await db().prepare('UPDATE documents SET data=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').bind(JSON.stringify(d),d.updatedAt,id,r.revision).run();if(result.meta.changes!==1){await env.BUCKET!.delete(key);ensure(false,'文件已更新，請重新載入後重傳。',409);}return reply({ok:true});
 }
 ensure(contentType.includes('application/json'),'請使用系統表單操作。',415);const raw=await request.text();ensure(raw.length<=180000,'操作內容過大。',413);let input:any;try{input=JSON.parse(raw);}catch{ensure(false,'資料格式不正確。');}const {action}=input;
 if(action==='setup'){
  ensure(workspaceAdmins(env).includes(user.email.trim().toLowerCase()),'僅網站擁有者指定的管理員可初始化工作區。',403);
  ensure(!row,'工作區已建立。',409);ensure(input.confirm===true&&textValue(input.name,80),'請確認你具有議會系統設置權限並填寫姓名。');const m={id:user.userId,email:user.email.toLowerCase(),name:textValue(input.name,80),roles:['admin'],active:true,consent:false};const w={name:'國立臺北科技大學學生議會',members:[m],invitations:[],policy:{mode:'hybrid',authority:'',paperChange:'',confirmed:false},events:[{time:new Date().toISOString(),actor:m.id,name:m.name,action:'建立議會工作區（私人網站完成管理員設定後再開放）'}]};const r=await db().prepare('INSERT OR IGNORE INTO workspace(id,revision,data) VALUES(?,?,?)').bind('council',1,JSON.stringify(w)).run();ensure(r.meta.changes===1,'工作區已由其他操作建立。',409);return reply({ok:true});
 }
 ensure(row,'請先建立議會工作區。');const w=row!.data;let m=memberOf(w,user.userId);
 if(action==='join'){
  ensure(!m,'你已是議會成員。');const invite=w.invitations.find((x:any)=>x.email===user.email.toLowerCase()&&!x.used);ensure(invite,'此帳號尚未獲邀加入，請聯絡管理員。',403);m={id:user.userId,email:user.email.toLowerCase(),name:invite.name,roles:invite.roles,active:true,consent:false};w.members.push(m);invite.used=true;w.events.push({time:new Date().toISOString(),actor:m.id,name:m.name,action:'以本人登入身分接受議會邀請'});await saveWorkspace(w,row!.revision);return reply({ok:true});
 }
 ensure(m,'此帳號尚未獲授權。',403);
 if(['consent','invite','member','policy'].includes(action)){
  ensure(Number(input.revision)===row!.revision,'設定已更新，請重新載入。',409);
  if(action==='consent'){m.consent=input.consent===true;m.consentTime=new Date().toISOString();}else{
   needAdmin(m);
   if(action==='invite'){
    const email=textValue(input.email,200).toLowerCase(),name=textValue(input.name,80),roles=(input.roles||[]).filter((r:string)=>r in ROLES);ensure(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&name&&roles.length,'請填寫姓名、正確 Email 及至少一項職務。');ensure(!w.members.some((x:any)=>x.email===email)&&!w.invitations.some((x:any)=>x.email===email&&!x.used),'此成員已存在或已受邀。');w.invitations.push({email,name,roles,used:false});
   }else if(action==='member'){
    const target=w.members.find((x:any)=>x.id===input.id);ensure(target,'找不到成員。');const roles=(input.roles||[]).filter((r:string)=>r in ROLES);ensure(roles.length,'至少保留一項職務。');ensure(!(target.roles.includes('admin')&&(!roles.includes('admin')||input.active===false)&&w.members.filter((x:any)=>x.active&&x.roles.includes('admin')).length===1),'至少須保留一位有效的系統管理員。');target.roles=roles;target.active=input.active!==false;
   }else{
    const mode=input.mode==='electronic'?'electronic':'hybrid',authority=textValue(input.authority,1000),paperChange=textValue(input.paperChange,1000);if(mode==='electronic')ensure(authority&&paperChange&&input.confirmed===true,'純電子模式須填列正式採行依據及公版紙本要求的修正／核准依據。');w.policy={mode,authority,paperChange,confirmed:input.confirmed===true,actor:m.id,time:new Date().toISOString()};
   }
  }
  w.events.push({time:new Date().toISOString(),actor:m.id,name:m.name,action:action==='consent'?(m.consent?'本人同意電子處理':'本人停止電子處理'):({invite:'新增成員邀請',member:'異動成員權限',policy:'異動採行依據'} as any)[action],details:{...input,revision:undefined}});await saveWorkspace(w,row!.revision);return reply({ok:true});
 }
 if(action==='create'){
  let importId='';
  if(input.transferId!==undefined){
   ensure(typeof input.transferId==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(input.transferId),'會議草稿識別碼無效。');
   importId='meeting-'+await hash({owner:m.id,transferId:input.transferId});
   const existing=await db().prepare('SELECT data FROM documents WHERE id=?').bind(importId).first<{data:string}>();
   if(existing){const d=JSON.parse(existing.data);ensure(d.owner===m.id&&d.origin?.transferId===input.transferId,'會議草稿識別碼不符。',409);return reply({ok:true,id:d.id,duplicate:true});}
  }
  const d:any=await createDocument(input.payload,w,m);
  if(importId){d.id=importId;d.origin={kind:'meeting-studio',transferId:input.transferId};await logEvent(d,m,'由會議六寶建立簽核草稿',{transferId:input.transferId,meetingNo:d.payload.meetingNo});}
  const saved=await db().prepare('INSERT OR IGNORE INTO documents(id,revision,data,updated_at) VALUES(?,?,?,?)').bind(d.id,1,JSON.stringify(d),d.updatedAt).run();
  if(!saved.meta.changes){const existing=await docRow(d.id);ensure(existing.data.owner===m.id&&importId,'文件識別碼衝突，請重新載入。',409);return reply({ok:true,id:d.id,duplicate:true});}
  return reply({ok:true,id:d.id});
 }
 const r=await docRow(String(input.id||''));ensure(Number(input.revision)===r.revision,'此文件已由其他人更新，請重新載入再操作。',409);const d=await transition(r.data,action,input.payload||{},w,m);
 if(action==='approve'&&d.payload.type==='file'){
  const seal=d.approvals.at(-1).seal,attachment=d.payload.attachments.find((f:any)=>f.key===seal.attachmentKey);
  if(/\.pdf$/i.test(attachment.name)){ensure(env.BUCKET,'附件空間尚未連線。');const object=await env.BUCKET!.get(attachment.key);ensure(object,'找不到待核章 PDF，未完成核章。',404);await validatePdfSeal(await object!.arrayBuffer(),seal);}
 }
 if(action==='submit'&&!d.number){await db().prepare('INSERT OR IGNORE INTO document_numbers(doc_id) VALUES(?)').bind(d.id).run();const n=await db().prepare('SELECT seq FROM document_numbers WHERE doc_id=?').bind(d.id).first<{seq:number}>();const year=Number(new Intl.DateTimeFormat('en',{timeZone:'Asia/Taipei',year:'numeric'}).format(new Date()))-1911;d.number=`試辦議字第${year}${String(n!.seq).padStart(5,'0')}號`;await logEvent(d,m,'編列系統試辦流水號',{number:d.number,note:'正式會議字號由程序委員會另行登錄。'});}
 const result=await db().prepare('UPDATE documents SET data=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').bind(JSON.stringify(d),d.updatedAt,d.id,r.revision).run();ensure(result.meta.changes===1,'文件已更新，請重新載入。',409);return reply({ok:true,id:d.id});
}catch(e){return fail(e);}}
async function hashBytes(bytes:ArrayBuffer){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');}
