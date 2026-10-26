import {workspaceAccess,deniedResponse} from './workspace-access.mjs';
import {cleanMeeting,meetingKey,publicMeeting,publicAttendance,attendanceStats,fromStudio} from '../lib/council-meetings.mjs';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const reply=(data,status=200)=>Response.json(data,{status,headers});
const fail=(message,status=400)=>{const e=Error(message);e.status=status;throw e;};
export function createCouncilMeetings({access=workspaceAccess,now=()=>new Date().toISOString()}={}){
 const files=async(db,id)=>(await db.prepare('SELECT id,name,mime,size,sha256,created_at FROM council_meeting_files WHERE meeting_id=? ORDER BY created_at,id').bind(id).all()).results;
 const row=async(db,id)=>db.prepare('SELECT * FROM council_meetings WHERE id=?').bind(id).first();
 function editable(record,who,rights){if(!record)fail('找不到會議。',404);if(record.owner!==who&&!rights.admin)fail('只有建立者或管理員可以修改這場會議。',403);}
 async function handle(request,env){try{
  const url=new URL(request.url),path=url.pathname,db=env.DB;if(!db)fail('資料庫尚未就緒。',503);
  if(request.method==='GET'&&path==='/api/council-meetings/public'){const rows=(await db.prepare('SELECT public_data FROM council_meetings WHERE public_data IS NOT NULL').all()).results;return reply(rows.map(r=>JSON.parse(r.public_data)).sort((a,b)=>b.date.localeCompare(a.date)));}
  if(request.method==='GET'&&path==='/api/council-meetings/attendance'){const rows=(await db.prepare('SELECT attendance_data FROM council_meetings WHERE attendance_data IS NOT NULL').all()).results,stats=attendanceStats(rows.map(r=>JSON.parse(r.attendance_data)),Object.fromEntries(['term','committee','from','to'].map(k=>[k,url.searchParams.get(k)||''])));for(const p of stats.persons)p.personId=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('council-public|'+p.term+'|'+p.personId)))].map(b=>b.toString(16).padStart(2,'0')).join('');return reply(stats);}
  if(path==='/api/council-meeting-files'&&request.method==='GET'){
   const id=url.searchParams.get('id'),file=await db.prepare('SELECT * FROM council_meeting_files WHERE id=?').bind(id).first();if(!file)fail('找不到附件。',404);const meeting=await row(db,file.meeting_id),publicFile=meeting?.public_data&&JSON.parse(meeting.public_data).files.some(f=>f.id===file.id);
   if(!publicFile){const rights=await access(request,env);if(!rights.allowed)return deniedResponse(request,rights);}
   const object=await env.BUCKET?.get(file.object_key);if(!object)fail('附件暫時無法下載。',404);return new Response(object.body,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename=\"meeting-file\"; filename*=UTF-8''"+encodeURIComponent(file.name),"Content-Security-Policy":"default-src 'none'; sandbox"}});
  }
  const rights=await access(request,env);if(!rights.allowed)return deniedResponse(request,rights);const who=request.headers.get('oai-authenticated-user-id');if(!who)fail('請先登入。',401);
  if(request.method==='GET'&&path==='/api/council-meetings'){
   const rows=(await db.prepare('SELECT * FROM council_meetings ORDER BY updated_at DESC').all()).results;
   return reply({admin:rights.admin,meetings:await Promise.all(rows.map(async r=>({id:r.id,revision:r.revision,data:JSON.parse(r.data),published:r.public_data?JSON.parse(r.public_data):null,attendancePublished:r.attendance_data?JSON.parse(r.attendance_data):null,updatedAt:r.updated_at,canEdit:r.owner===who||rights.admin,files:await files(db,r.id)})))});
  }
  if(request.method!=='POST')fail('不支援此操作。',405);if(request.headers.get('origin')!==url.origin)fail('請從本網站操作。',403);
  if(path==='/api/council-meeting-files'){
   if(Number(request.headers.get('content-length')||0)>11*1024*1024)fail('單檔最多 10 MB。',413);let size=0;const chunks=[];const reader=request.body?.getReader();if(!reader)fail('缺少附件。');try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>11*1024*1024){await reader.cancel();fail('單檔最多 10 MB。',413);}chunks.push(value);}}finally{reader.releaseLock();}
   const form=await new Response(new Blob(chunks),{headers:{'content-type':request.headers.get('content-type')}}).formData(),id=form.get('meetingId'),record=await row(db,id);editable(record,who,rights);const file=form.get('file');if(!file||typeof file==='string'||!file.size||file.size>10*1024*1024||file.name.length>300||/[\x00-\x1f/\\]/.test(file.name)||! /\.(pdf|docx|xlsx|csv|txt|png|jpe?g)$/i.test(file.name))fail('請選擇 10 MB 內的 PDF、Word、Excel、CSV、文字或圖片。');
   const existing=await files(db,id);if(existing.length>=40)fail('單場會議附件最多 40 份。');const bytes=await file.arrayBuffer(),sha=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join(''),duplicate=existing.find(f=>f.sha256===sha&&f.name===file.name);if(duplicate)return reply({file:duplicate,duplicate:true});
   const fileId=crypto.randomUUID(),key='council-meetings/'+id+'/'+fileId;await env.BUCKET.put(key,bytes);try{await db.prepare('INSERT INTO council_meeting_files (id,meeting_id,object_key,name,mime,size,sha256,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(fileId,id,key,file.name,file.type||'application/octet-stream',file.size,sha,now()).run();}catch(e){await env.BUCKET.delete(key);throw e;}return reply({file:{id:fileId,name:file.name,size:file.size}},201);
  }
  if(path!=='/api/council-meetings')fail('找不到此操作。',404);
  const raw=await request.text();if(raw.length>300000)fail('資料過大，請分批匯入。',413);let input;try{input=JSON.parse(raw);}catch{fail('資料格式錯誤。');}const stamp=now();
  if(input.action==='import_studio'){input.data=fromStudio(input.data);input.action='save';}
  if(input.action==='save'){
   const data=cleanMeeting(input.data),key=meetingKey(data),id=input.id||crypto.randomUUID();if(typeof id!=='string'||! /^[a-f0-9-]{36}$/i.test(id))fail('會議識別無效。');const old=await row(db,id);if(old){editable(old,who,rights);if(!Number.isSafeInteger(input.revision)||old.revision!==input.revision)fail('會議已更新，請重新載入後再修改。',409);}
   const duplicate=await db.prepare('SELECT id FROM council_meetings WHERE meeting_key=? AND id!=?').bind(key,id).first();if(duplicate)return reply({error:'相同會議已存在，請選取既有紀錄。',existingId:duplicate.id},409);
   if(old){const result=await db.prepare('UPDATE council_meetings SET data=?,meeting_key=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').bind(JSON.stringify(data),key,stamp,id,input.revision).run();if(result.meta.changes!==1)fail('會議已更新，請重新載入。',409);}else{try{await db.prepare('INSERT INTO council_meetings (id,meeting_key,owner,revision,data,created_at,updated_at) VALUES (?,?,?,1,?,?,?)').bind(id,key,who,JSON.stringify(data),stamp,stamp).run();}catch{fail('相同會議可能已建立，請重新載入確認。',409);}}
   return reply({id,revision:old?old.revision+1:1,data},old?200:201);
  }
  const record=await row(db,input.id);editable(record,who,rights);if(record.revision!==input.revision)fail('會議已更新，請先重新載入。',409);if(input.confirm!==true)fail('請明確確認這次公開或撤下操作。');const data=JSON.parse(record.data),actor=typeof input.confirmer==='string'?input.confirmer.trim():'';let column,value;
  if(input.action==='publish'){
   if(!actor||actor.length>100||input.privacyConfirmed!==true||!Array.isArray(input.publicFileIds))fail('請填確認人、勾選保密確認並核對公開附件。');const all=await files(db,record.id),chosen=all.filter(f=>input.publicFileIds.includes(f.id));if(chosen.length!==new Set(input.publicFileIds).size)fail('附件不屬於本場會議。');column='public_data';value=JSON.stringify(publicMeeting(data,record.id,chosen,actor,stamp));
  }else if(input.action==='publish_attendance'){
   if(!actor||actor.length>100||input.privacyConfirmed!==true)fail('請核對實際出席並確認同意公開姓名及統計。');column='attendance_data';value=JSON.stringify(publicAttendance(data,record.id,actor,stamp));
  }else if(input.action==='withdraw'){column='public_data';value=null;}else if(input.action==='withdraw_attendance'){column='attendance_data';value=null;}else fail('未知操作。');
  const result=await db.prepare('UPDATE council_meetings SET '+column+'=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').bind(value,stamp,record.id,input.revision).run();if(result.meta.changes!==1)fail('會議已更新，請重新載入。',409);return reply({id:record.id,revision:record.revision+1});
 }catch(e){return reply({error:e.status?e.message:e instanceof Error&&!/SQLITE|D1|R2|database/i.test(e.message)?e.message:'操作暫時無法完成，請稍後重試。'},e.status||400);}}
 return {handle};
}
export const councilMeetings=createCouncilMeetings();
