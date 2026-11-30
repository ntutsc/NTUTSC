import type {Data} from './report-model';
import {publicProjection} from './report-validation';

export function sessionDetails(d:Data){
 return {title:d.title.trim(),date:d.date,start:d.start||'',meetingType:d.meetingType||'',session:d.session||'',kind:d.kind||'正式會議'};
}

export async function stableId(parts:string[]){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(parts)));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

export type ReportRow={id:string;owner:string;data:string;updated:string};
export function sessionOverview(sessions:{id:string;data:string}[],rows:ReportRow[],owner:string,admin:boolean){
 const byId=new Map(sessions.map(s=>[s.id,{id:s.id,...sessionDetails(JSON.parse(s.data)),mineId:'',mineStatus:'',submitted:0,entries:[] as Data[]}]));
 for(const row of rows){
  const d=JSON.parse(row.data), group=byId.get(d.sharedSessionId);
  if(!d.individualReport||!group)continue;
  if(row.owner===owner){group.mineId=row.id;group.mineStatus=d.status;}
  if(d.status!=='已提交')continue;
  group.submitted++;
  if(admin)group.entries.push({name:d.name,summary:d.rightsSummary,reportType:d.reportType,cases:(d.cases||[]).map((c:Data)=>({title:c.title,decision:c.decision,impact:c.impact,nextAction:c.nextAction}))});
 }
 return [...byId.values()].sort((a,b)=>b.date.localeCompare(a.date)||b.start.localeCompare(a.start)||a.title.localeCompare(b.title,'zh-Hant'));
}

export function publicSessionReports(rows:ReportRow[]){
 const groups=new Map<string,Data>();
 for(const row of rows){
  const d=JSON.parse(row.data), [safe]=publicProjection(d,row.id);
  if(!safe)continue;
  const key=d.individualReport&&d.sharedSessionId?'session-'+d.sharedSessionId:row.id;
  const group=groups.get(key)||{id:key,title:safe.title,date:safe.date,meetingType:safe.meetingType,summaries:[],links:[]};
  group.summaries.push(safe.summary);
  group.links=[...new Set([...group.links,...safe.links])];
  groups.set(key,group);
 }
 return [...groups.values()].sort((a,b)=>b.date.localeCompare(a.date)||a.title.localeCompare(b.title,'zh-Hant'));
}
