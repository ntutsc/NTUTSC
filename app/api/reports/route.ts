import {getDb} from '../../../db';
import {reports,reportFiles,reportSessions} from '../../../db/schema';
import {getReportAccess,reportAuthorName,accessDenied,privateHeaders} from '../../report-access';
import {and,eq} from 'drizzle-orm';
import {validatePayload,publicProjection} from '../../report-validation';
import {sessionOverview,publicSessionReports,sessionDetails,stableId} from '../../report-sessions';

const error=(message:string,status:number)=>Response.json({error:message},{status,headers:privateHeaders});
export async function GET(req:Request){
 const query=new URL(req.url).searchParams,db=getDb();
 if(query.has('public')){
  const rows=await db.select().from(reports);
  const data=query.get('grouped')==='1'?publicSessionReports(rows):rows.flatMap(row=>publicProjection(JSON.parse(row.data),row.id));
  return Response.json(data,{headers:privateHeaders});
 }
 const access=await getReportAccess();
 if(!access.user||!access.role)return accessDenied(access);
 if(query.get('view')==='sessions'){
  const [sessions,rows]=await Promise.all([db.select().from(reportSessions),db.select().from(reports)]);
  return Response.json(sessionOverview(sessions,rows,access.user.userId,access.role==='admin'),{headers:privateHeaders});
 }
 const rows=await db.select().from(reports).where(eq(reports.owner,access.user.userId));
 return Response.json(rows.map(r=>({...JSON.parse(r.data),id:r.id,updated:r.updated})),{headers:privateHeaders});
}
export async function POST(req:Request){
 if(req.headers.get('origin')!==new URL(req.url).origin)return error('請從本網站操作',403);
 const access=await getReportAccess();
 if(!access.user||!access.role)return accessDenied(access);
 const user=access.user,db=getDb();
 let raw;
 try{const text=await req.text();if(text.length>200000)return error('內容超過 200 KB，請改用連結記錄。',413);raw=JSON.parse(text);}
 catch{return error('資料格式錯誤',400);}
 const result=validatePayload(raw);
 if(result.error)return error(result.error,400);
 const d=result.data!;
 for(const f of d.files||[]){
  const [file]=await db.select().from(reportFiles).where(eq(reportFiles.id,f.id));
  if(!file||file.owner!==user.userId)return error('附件不屬於目前帳號，請重新上傳。',403);
  Object.assign(f,{name:file.name,type:file.mime,size:Number(file.size)});
 }
 const [old]=d.id?await db.select().from(reports).where(eq(reports.id,d.id)):[];
 if(old&&old.owner!==user.userId)return error('無修改權限',403);
 const previous=old?JSON.parse(old.data):null;
 if(old&&!!previous.individualReport!==d.individualReport)return error('此回報的填報方式已變更，請重新載入。',409);
 let id=d.id||crypto.randomUUID(),details;
 if(d.individualReport){
  if(d.representatives.length!==1)return error('個人回報請只填寫本人的出席情形。',400);
  if(d.id&&!old)return error('請從同場會議清單重新開啟本人的回報。',409);
  if(old&&previous.sharedSessionId!==d.sharedSessionId)return error('已儲存的回報不能移至其他場次。',409);
  if(d.sharedSessionId){
   const [session]=await db.select().from(reportSessions).where(eq(reportSessions.id,d.sharedSessionId));
   if(!session)return error('找不到此場會議，請重新整理場次。',404);
   details=sessionDetails(JSON.parse(session.data));
   Object.assign(d,details);
  }else{
   details=sessionDetails(d);
   d.sharedSessionId=await stableId([details.date,details.title,details.start,details.session,details.meetingType,details.kind].map(s=>s.normalize('NFKC').trim().replace(/\s+/g,' ')));
  }
  d.name=await reportAuthorName(user);
  d.representatives[0].name=d.name;
  d.coConfirm='本人獨立填報';
  id=await stableId([user.userId,d.sharedSessionId]);
 }else d.sharedSessionId='';
 const updated=new Date(Math.max(Date.now(),old?Date.parse(old.updated)+1:0)).toISOString();
 const values={id,owner:user.userId,data:JSON.stringify({...d,id}),updated};
 if(old){
  if(d.individualReport&&raw.updated!==old.updated)return error('本人回報已有更新，請重新載入。',409);
  const where=d.individualReport?and(eq(reports.id,id),eq(reports.updated,old.updated)):eq(reports.id,id);
  const changed=await db.update(reports).set(values).where(where).returning({id:reports.id});
  if(!changed.length)return error('本人回報已有更新，請重新載入。',409);
 }else if(d.individualReport){
  const [,added]=await db.batch([
   db.insert(reportSessions).values({id:d.sharedSessionId,data:JSON.stringify(details)}).onConflictDoNothing(),
   db.insert(reports).values(values).onConflictDoNothing().returning({id:reports.id})
  ]);
  if(!added.length)return error('你已填過這場會議，請從場次清單接續自己的回報。',409);
 }else{
  const added=await db.insert(reports).values(values).onConflictDoNothing().returning({id:reports.id});
  if(!added.length)return error('回報識別碼重複，請重新載入。',409);
 }
 return Response.json({id,updated,sharedSessionId:d.sharedSessionId},{headers:privateHeaders});
}
