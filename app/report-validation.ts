import {normalize,blank,Data} from './report-model';
export function validatePayload(raw:any):{error?:string,data?:Data}{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return {error:'回報格式錯誤'};
 if(typeof raw.title!=='string'||!raw.title.trim()||raw.title.length>200||typeof raw.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(raw.date)||Number.isNaN(Date.parse(raw.date)))return {error:'請確認會議名稱與日期'};
 if(raw.id!==undefined&&(typeof raw.id!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(raw.id)))return {error:'回報識別碼格式錯誤'};
 if(!Array.isArray(raw.cases)||raw.cases.length>60)return {error:'案件數量或格式錯誤（最多 60 案）'};
 const flat=(x:any)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.values(x).every(v=>typeof v==='string'||typeof v==='boolean'||typeof v==='number'||v===null);
 if(raw.representatives!==undefined&&(!Array.isArray(raw.representatives)||raw.representatives.length>100||raw.representatives.some((r:any)=>!flat(r)||typeof r.name!=='string')))return {error:'代表資料格式錯誤'};
 if(raw.cases.some((c:any)=>!c||typeof c!=='object'||Array.isArray(c)||(c.speakers!==undefined&&(!Array.isArray(c.speakers)||c.speakers.length>100||c.speakers.some((s:any)=>!flat(s))))||Object.entries(c).some(([k,v])=>k!=='speakers'&&v!==null&&!['string','boolean','number'].includes(typeof v))))return {error:'案件或發言資料格式錯誤'};
 if(raw.councilTasks!==undefined&&(!Array.isArray(raw.councilTasks)||raw.councilTasks.length>100||raw.councilTasks.some((x:any)=>!flat(x))))return {error:'議會追蹤資料格式錯誤'};
 if(raw.archive!==undefined&&(!Array.isArray(raw.archive)||raw.archive.some((x:any)=>typeof x!=='string')))return {error:'歸檔資料格式錯誤'};
 if(raw.files!==undefined&&(!Array.isArray(raw.files)||raw.files.length>30||raw.files.some((f:any)=>!f||typeof f.id!=='string'||typeof f.name!=='string'||typeof f.type!=='string'||typeof f.size!=='number'||f.size<0||f.size>10485760)))return {error:'附件清單格式錯誤'};
 if(Object.entries(raw).some(([k,v])=>!['cases','representatives','councilTasks','archive','files'].includes(k)&&v!==null&&!['string','boolean','number'].includes(typeof v)))return {error:'欄位格式錯誤'};
 if(raw.files&&((raw.files.reduce((n:number,f:any)=>n+f.size,0)>25*1024*1024)||new Set(raw.files.map((f:any)=>f.id)).size!==raw.files.length))return {error:'附件合計超過 25 MB 或有重複檔案'};
 const defaults:Data=blank();for(const [k,v] of Object.entries(raw)){if(k in defaults&&!Array.isArray(defaults[k])&&typeof v!==typeof defaults[k])return {error:'欄位 '+k+' 的格式錯誤'}}
 const d=normalize(raw);if(d.status!=='草稿'&&d.status!=='已提交')return {error:'回報狀態錯誤'};
 for(const k of Object.keys(d)){if(typeof d[k]==='string'&&d[k].length>30000)return {error:'單一欄位文字過長'}}
 d.cases=d.cases.map((c:Data)=>({...c,speakers:c.speakers.map((s:Data)=>({...s,vote:c.voteMethod==='不記名表決'?'':s.vote}))}));
 if(d.attendancePublic&&(!d.attendanceConfirmed||!d.attendanceConfirmer?.trim()||!d.meetingType?.trim()||!d.session?.trim()||d.representatives.some((r:Data)=>!['全程','部分','請假','缺席'].includes(r.attendance))||new Set(d.representatives.map((r:Data)=>r.name.trim())).size!==d.representatives.length))return {error:'公開出席統計前，請填寫會議類別、次別、確認人，並確認各代表實際出席狀態且無重複姓名'};
 if(d.status==='已提交'&&d.version===2&&(!d.name?.trim()||!d.rightsSummary?.trim()||!d.submitterConfirm?.trim()||!d.submitterDate||!d.representatives.length||d.representatives.some((r:Data)=>!r.name.trim())||d.coConfirm==='尚待確認'||(d.representatives.length>1&&d.coConfirm!=='已確認')))return {error:'提交前請完成代表、摘要、填表人與提交人確認'};
 if(d.publish&&(!d.summary?.trim()||d.status!=='已提交'||d.visibility==='限內部'||!d.visibilityConfirmed||!d.visibilityConfirmer?.trim()||!d.publisher?.trim()||d.publishState!=='已公開'))return {error:'發布摘要前，請填寫摘要、確認人及公告負責人，確認公開範圍並提交回報'};
 return {data:d};
}
export function publicProjection(d:Data,id:string){if(d.publish!==true||d.status!=='已提交'||typeof d.summary!=='string'||!d.summary.trim()||d.visibility==='限內部'||(d.version===2&&(!d.visibilityConfirmed||d.publishState!=='已公開')))return [];const links=String(d.publicLinks||'').split(/\n/).filter(link=>{try{const u=new URL(link.trim());return u.protocol==='https:'&&!u.username&&!u.password}catch{return false}}).slice(0,10);return [{id,title:d.title,date:d.date,meetingType:d.meetingType||'',summary:d.summary,links}]}
