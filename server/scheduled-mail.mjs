import {requireGoogleConnection,ensureSameOrigin,AppError,errorResponse} from './google-auth.mjs';
import {dispatchInternals,handleGoogleDispatch,validatePreparedPdfs} from './google-dispatch.mjs';
import {workspaceAccess} from './workspace-access.mjs';

const LIMIT=29*1024*1024,WINDOW=90*60*1000,STALE=15*60*1000,MAX_WAIT=90*86400000;
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const bad=(code,message,status=400)=>{throw new AppError(code,message,status);};
const changed=r=>Number(r?.meta?.changes??r?.changes??0)>0;
export function scheduledTime(value,now=Date.now()){
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value))bad('INVALID_SCHEDULE_TIME','請指定含時區的寄送時間。');
 const time=Date.parse(value);if(!Number.isFinite(time)||time<now+60000||time>now+MAX_WAIT)bad('INVALID_SCHEDULE_TIME','請選擇至少一分鐘後、90 天內的寄送時間。');return time;
}
function view(row){const m=JSON.parse(row.manifest_json);return {id:row.id,fingerprint:row.fingerprint,meetingName:m.meetingName,subject:m.subject,recipients:m.recipients,fileCount:m.documents.length+m.materials.length+6,scheduledAt:row.scheduled_at,status:row.status,revision:row.revision,createdAt:row.created_at,sentAt:row.sent_at||null,errorCode:row.error_code||'',messageId:row.message_id||''};}
export function createScheduledMail(deps={}){
 const now=deps.now||Date.now,auth=deps.auth||requireGoogleConnection,access=deps.access||workspaceAccess,dispatch=deps.dispatch||handleGoogleDispatch;
 async function owner(request,env){const a=await access(request,env);if(!a.allowed)bad('SCHEDULE_ACCESS_DENIED',a.signedIn?'此帳號未取得議會功能權限。':'請先登入議會帳號。',a.signedIn?403:401);return {id:request.headers.get('oai-authenticated-user-id'),email:request.headers.get('oai-authenticated-user-email')};}
 async function runner(db,id){return db.prepare('SELECT last_tick FROM meeting_schedule_runner WHERE owner_id=?').bind(id).first();}
 async function find(db,id,who){return db.prepare('SELECT * FROM meeting_dispatch_schedules WHERE id=? AND owner_id=?').bind(id,who).first();}
 async function clean(env,row){try{const files=JSON.parse(row.files_json);for(const file of files)await env.BUCKET.delete(file.key);await env.DB.prepare('UPDATE meeting_dispatch_schedules SET files_json=? WHERE id=? AND owner_id=? AND status NOT IN (\'queued\',\'processing\')').bind('[]',row.id,row.owner_id).run();}catch{/* Keep keys so the next tick can finish cleanup. */}}
 async function list(request,env){const who=await owner(request,env),heartbeat=await runner(env.DB,who.id);const rows=await env.DB.prepare('SELECT * FROM meeting_dispatch_schedules WHERE owner_id=? ORDER BY created_at DESC LIMIT 100').bind(who.id).all();return {ok:true,ready:!!heartbeat&&now()-heartbeat.last_tick<WINDOW,lastRunAt:heartbeat?.last_tick||null,timeZone:'Asia/Taipei',checkEveryMinutes:60,items:rows.results.map(view)};}
 async function create(request,env,who){
  if(!env.BUCKET)bad('STORAGE_UNAVAILABLE','待寄附件儲存空間尚未就緒。',503);
  const context=await auth(request,env,{requiredScopes:['https://www.googleapis.com/auth/drive']});if(context.userId!==who.id)bad('SCHEDULE_OWNER_MISMATCH','請使用原承辦帳號建立排程。',403);
  const hb=await runner(env.DB,who.id);if(!hb||now()-hb.last_tick>=WINDOW)bad('SCHEDULER_UNAVAILABLE','雲端排程檢查尚未就緒或已中斷，請稍後重新整理。',503);
  if(!/^multipart\/form-data;\s*boundary=/i.test(request.headers.get('content-type')||''))bad('INVALID_UPLOAD','請使用完整的六寶資料包。');
  if(Number(request.headers.get('content-length')||0)>LIMIT)bad('FILES_TOO_LARGE','排程資料包超過 29 MB。',413);
  let received=0;const body=request.body?.pipeThrough(new TransformStream({transform(chunk,c){received+=chunk.byteLength;if(received>LIMIT)c.error(new Error('Upload too large'));else c.enqueue(chunk);}}));
  if(!body)bad('INVALID_UPLOAD','缺少排程資料包。');let form;try{form=await new Response(body,{headers:{'content-type':request.headers.get('content-type')}}).formData();}catch{bad('INVALID_UPLOAD','資料包過大或上傳不完整。',413);}
  if([...form.keys()].some(k=>!['manifest','files','pdfs','scheduledAt','requestId','confirm'].includes(k))||['manifest','scheduledAt','requestId','confirm'].some(k=>form.getAll(k).length!==1)||form.get('confirm')!=='true')bad('SCHEDULE_CONFIRM_REQUIRED','請明確確認收件名單、資料及排程寄送時間。');
  const id=form.get('requestId');if(typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id))bad('INVALID_SCHEDULE_ID','排程識別碼無效。');
  const stamp=now(),time=scheduledTime(form.get('scheduledAt'),stamp),text=form.get('manifest');if(typeof text!=='string'||text.length>256*1024)bad('INVALID_MANIFEST','寄送清單無效。');let manifest;try{manifest=JSON.parse(text);}catch{bad('INVALID_MANIFEST','寄送清單無效。');}
  const files=form.getAll('files'),pdfs=form.getAll('pdfs'),plan=await dispatchInternals.validateManifest(manifest,files);
  await validatePreparedPdfs(manifest,pdfs,plan,deps.checkPdfFonts);
  if([...files,...pdfs].reduce((sum,f)=>sum+f.size,0)>28*1024*1024)bad('FILES_TOO_LARGE','Word、PDF 與附件合計不得超過 28 MB。',413);
  const previous=await find(env.DB,id,who.id);if(previous){if(previous.fingerprint!==plan.key||previous.scheduled_at!==time)bad('SCHEDULE_ID_CONFLICT','這個排程請求已保存其他內容，請重新核對。',409);return json({ok:true,item:view(previous),duplicate:true});}
  const sent=await env.DB.prepare('SELECT status FROM meeting_dispatch_jobs WHERE owner_id=? AND fingerprint=?').bind(who.id,plan.key).first();if(sent&&(!['failed','archived'].includes(sent.status)))bad('DISPATCH_ALREADY_STARTED','相同資料已寄出或已有寄送工作，請先確認寄件備份。',409);
  const active=await env.DB.prepare('SELECT * FROM meeting_dispatch_schedules WHERE owner_id=? AND fingerprint=? AND status IN (\'queued\',\'processing\')').bind(who.id,plan.key).first();if(active)return json({ok:true,item:view(active),duplicate:true});
  if(Number((await env.DB.prepare('SELECT COUNT(*) AS count FROM meeting_dispatch_schedules WHERE owner_id=? AND status IN (\'queued\',\'processing\')').bind(who.id).first()).count)>=50)bad('SCHEDULE_LIMIT','待寄排程最多 50 筆，請先處理既有排程。',409);
  const stored=[],uploadId=crypto.randomUUID();try{
   for(const [index,file]of [...files,...pdfs].entries()){const key='scheduled-mail/'+id+'/'+uploadId+'/'+index;await env.BUCKET.put(key,await file.arrayBuffer());stored.push({key,name:file.name,type:file.type,kind:index<files.length?'files':'pdfs'});}
   const result=await env.DB.prepare('INSERT OR IGNORE INTO meeting_dispatch_schedules (id,owner_id,owner_email,fingerprint,scheduled_at,status,revision,manifest_json,files_json,created_at,updated_at) VALUES (?,?,?,?,?,\'queued\',1,?,?,?,?)').bind(id,who.id,who.email,plan.key,time,JSON.stringify(manifest),JSON.stringify(stored),stamp,stamp).run();
   if(!changed(result)){for(const f of stored)await env.BUCKET.delete(f.key);const collision=await env.DB.prepare('SELECT * FROM meeting_dispatch_schedules WHERE owner_id=? AND fingerprint=? AND status IN (\'queued\',\'processing\')').bind(who.id,plan.key).first();if(collision)return json({ok:true,item:view(collision),duplicate:true});bad('SCHEDULE_CONFLICT','排程已變更，請更新清單。',409);}
   return json({ok:true,item:view(await find(env.DB,id,who.id))},201);
  }catch(error){if(!await find(env.DB,id,who.id))for(const f of stored)try{await env.BUCKET.delete(f.key);}catch{}throw error;}
 }
 async function update(request,env,who){let data;const text=await request.text();if(text.length>4000)bad('INVALID_REQUEST','要求過大。');try{data=JSON.parse(text);}catch{bad('INVALID_REQUEST','排程資料格式錯誤。');}if(data?.action==='check_due'){if(data.confirm!==true||Object.keys(data).some(k=>!['action','confirm'].includes(k)))bad('SCHEDULE_CONFIRM_REQUIRED','請確認檢查已到期項目。');return json(await process(request,env));}if(!data||data.confirm!==true||!['cancel','reschedule'].includes(data.action)||!Number.isSafeInteger(data.revision))bad('SCHEDULE_CONFIRM_REQUIRED','請確認要取消或調整的排程。');const row=await find(env.DB,data.id,who.id);if(!row)bad('SCHEDULE_NOT_FOUND','找不到這筆排程。',404);if(row.status!=='queued')bad('SCHEDULE_NOT_QUEUED','這筆排程已開始或已結束，無法取消或修改。',409);if(row.revision!==data.revision)bad('SCHEDULE_CONFLICT','排程已在另一個視窗變更，請更新清單。',409);
  const time=data.action==='reschedule'?scheduledTime(data.scheduledAt,now()):row.scheduled_at,status=data.action==='cancel'?'cancelled':'queued';const result=await env.DB.prepare('UPDATE meeting_dispatch_schedules SET status=?,scheduled_at=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND revision=? AND status=\'queued\'').bind(status,time,now(),row.id,who.id,data.revision).run();if(!changed(result))bad('SCHEDULE_CONFLICT','排程已開始或被變更，請更新清單。',409);const updated=await find(env.DB,row.id,who.id);if(status==='cancelled')await clean(env,updated);return json({ok:true,item:view(updated)});
 }
 async function handle(request,env){try{if(request.method==='GET')return json(await list(request,env));if(request.method!=='POST')bad('METHOD_NOT_ALLOWED','此操作僅接受 GET 或 POST。',405);ensureSameOrigin(request);const who=await owner(request,env);return /^application\/json\b/i.test(request.headers.get('content-type')||'')?await update(request,env,who):await create(request,env,who);}catch(error){return errorResponse(error);}}
 async function process(request,env){
  const who=await owner(request,env),stamp=now();await env.DB.prepare('INSERT INTO meeting_schedule_runner (owner_id,last_tick) VALUES (?,?) ON CONFLICT(owner_id) DO UPDATE SET last_tick=excluded.last_tick').bind(who.id,stamp).run();
  // A crashed runner is never replayed automatically: Gmail has no exactly-once send key.
  await env.DB.prepare('UPDATE meeting_dispatch_schedules SET status=\'uncertain\',error_code=\'RUNNER_INTERRUPTED\',updated_at=?,revision=revision+1 WHERE owner_id=? AND status=\'processing\' AND started_at<?').bind(stamp,who.id,stamp-STALE).run();
  const garbage=await env.DB.prepare('SELECT * FROM meeting_dispatch_schedules WHERE owner_id=? AND status IN (\'sent\',\'cancelled\') AND files_json!=\'[]\' LIMIT 3').bind(who.id).all();for(const row of garbage.results)await clean(env,row);
  const row=await env.DB.prepare('SELECT * FROM meeting_dispatch_schedules WHERE owner_id=? AND status=\'queued\' AND scheduled_at<=? ORDER BY scheduled_at,id LIMIT 1').bind(who.id,stamp).first();if(!row)return {ok:true,processed:0};
  const claim=await env.DB.prepare('UPDATE meeting_dispatch_schedules SET status=\'processing\',started_at=?,updated_at=?,revision=revision+1 WHERE id=? AND owner_id=? AND revision=? AND status=\'queued\' AND scheduled_at<=?').bind(stamp,stamp,row.id,who.id,row.revision,stamp).run();if(!changed(claim))return {ok:true,processed:0};
  let result,status='needs_attention',errorCode='SCHEDULE_EXECUTION_FAILED',messageId='',sentAt=null;
  try{
   const form=new FormData();form.append('manifest',row.manifest_json);
   for(const f of JSON.parse(row.files_json)){const object=await env.BUCKET.get(f.key);if(!object)bad('SCHEDULE_FILE_MISSING','待寄檔案遺失，尚未寄送。',409);form.append(f.kind,new File([await object.arrayBuffer()],f.name,{type:f.type}));}
   const response=await dispatch(new Request(new URL('/api/google/dispatch',request.url),{method:'POST',headers:{Origin:new URL(request.url).origin,'oai-authenticated-user-id':who.id,'oai-authenticated-user-email':who.email},body:form}),env);result=await response.json();
   if(result.status==='sent'&&result.messageId){status='sent';messageId=result.messageId;sentAt=result.sentAt||now();errorCode=null;}
   else if(['send_pending','send_uncertain','uncertain'].includes(result.status)){status='uncertain';errorCode='SEND_OUTCOME_UNCERTAIN';}
   else errorCode=result.error?.code||result.errorCode||'SCHEDULE_EXECUTION_FAILED';
  }catch(error){const job=await env.DB.prepare('SELECT status,message_id,sent_at FROM meeting_dispatch_jobs WHERE owner_id=? AND fingerprint=?').bind(who.id,row.fingerprint).first();if(job?.status==='sent'&&job.message_id){status='sent';messageId=job.message_id;sentAt=job.sent_at;errorCode=null;}else if(['send_pending','send_uncertain'].includes(job?.status)){status='uncertain';errorCode='SEND_OUTCOME_UNCERTAIN';}else errorCode=error instanceof AppError?error.code:'SCHEDULE_EXECUTION_FAILED';}
  await env.DB.prepare('UPDATE meeting_dispatch_schedules SET status=?,error_code=?,message_id=?,sent_at=?,updated_at=?,revision=revision+1 WHERE id=? AND owner_id=? AND status=\'processing\' AND started_at=?').bind(status,errorCode,messageId,sentAt,now(),row.id,who.id,stamp).run();if(status==='sent')await clean(env,{...row,status});
  return {ok:true,processed:1,sent:status==='sent'?1:0,needsAttention:status==='sent'?0:1,status};
 }
 return {handle,process,list};
}
export const scheduledMail=createScheduledMail();
