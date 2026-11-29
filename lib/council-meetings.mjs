import {cleanBills,publishedBills} from './council-bills.mjs';
export const ATTENDANCE=['待確認','出席','部分出席','請假','缺席'];
const text=(value,max=200)=>{if(value==null)return '';if(typeof value!=='string')throw Error('文字欄位格式錯誤。');const s=value.trim();if(s.length>max)throw Error('欄位過長，請縮短內容；資料未被截短。');return s;};
export function validDate(value){if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(value+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;}
export function normalizeDate(value){const s=String(value||'').trim(),m=s.match(/(?:中華民國|民國)?\s*(\d{2,4})[年/.\-](\d{1,2})[月/.\-](\d{1,2})/);if(!m)return '';const y=+m[1]<1911?+m[1]+1911:+m[1],out=`${y}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;return validDate(out)?out:'';}
export function cleanMeeting(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('會議資料格式錯誤。');
 const d={title:text(input.title),date:text(input.date,10),time:text(input.time,5),term:text(input.term,60),committee:text(input.committee,100),reference:text(input.reference,80),location:text(input.location),chair:text(input.chair,100),recorder:text(input.recorder,100),summary:text(input.summary,10000),notes:text(input.notes,50000),source:text(input.source,300),links:[],attendance:[],bills:cleanBills(input.bills)};
 if(!d.title)throw Error('請填寫會議名稱。');if(d.date&&!validDate(d.date))throw Error('日期格式不正確。');if(d.time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time))throw Error('時間格式不正確。');
 if(!Array.isArray(input.links||[])||(input.links||[]).length>20)throw Error('公開資料連結最多 20 筆。');
 d.links=(input.links||[]).map(v=>{const url=text(v,1500);let u;try{u=new URL(url);}catch{throw Error('公開資料連結須為完整 HTTPS 網址。');}if(u.protocol!=='https:'||u.username||u.password)throw Error('公開資料連結須為無帳密的 HTTPS 網址。');return u.href;});
 if(!Array.isArray(input.attendance||[])||(input.attendance||[]).length>500)throw Error('單場名單最多 500 人。');const ids=new Set();
 d.attendance=(input.attendance||[]).map(p=>{const personId=text(p.personId,180),name=text(p.name,100),role=text(p.role,150),status=text(p.status,20)||'待確認';if(!personId||!name||ids.has(personId)||!ATTENDANCE.includes(status))throw Error('出席名單含重複識別、空白姓名或無效狀態。');ids.add(personId);return {personId,name,role,status,counted:p.counted===true};});
 return d;
}
export function meetingKey(d){return [d.term,d.committee,d.date,d.title].map(s=>s.normalize('NFKC').replace(/\s+/g,'').toLowerCase()).join('|');}
export function publicMeeting(d,id,files,actor,now){
 if(!d.date||!d.term||!d.committee||!d.summary)throw Error('公開前請填妥日期、屆次／學年度、委員會與公開摘要。');
 return {id,title:d.title,date:d.date,time:d.time,term:d.term,committee:d.committee,reference:d.reference,location:d.location,summary:d.summary,bills:publishedBills(d.bills),links:d.links,files:files.map(f=>({id:f.id,name:f.name,size:f.size})),confirmedBy:actor,publishedAt:now};
}
export function publicAttendance(d,id,actor,now){
 if(!d.date||!d.term||!d.committee||!d.attendance.some(p=>p.counted))throw Error('請填妥會議日期、屆次／學年度、委員會及應出席名單。');
 return {id,title:d.title,date:d.date,term:d.term,committee:d.committee,reference:d.reference,people:d.attendance.filter(p=>p.counted).map(({personId,name,role,status})=>({personId,name,role,status})),confirmedBy:actor,publishedAt:now};
}
export function attendanceStats(records,filters={}){
 const filtered=records.filter(r=>['term','committee'].every(k=>!filters[k]||r[k]===filters[k])&&(!filters.from||r.date>=filters.from)&&(!filters.to||r.date<=filters.to)),groups=new Map();
 for(const r of filtered){const key=meetingKey(r);if(!groups.has(key))groups.set(key,{...r,people:[]});groups.get(key).people.push(...r.people);}
 const list=[...groups.values()],people=new Map(),meetings=[];let confirmed=0,arrived=0,pending=0,conflicts=0;
 for(const r of list){const members=new Map();for(const p of r.people){if(!members.has(p.personId))members.set(p.personId,{...p,states:new Set(),names:new Set()});members.get(p.personId).states.add(p.status);members.get(p.personId).names.add(p.name);}r.people=[...members.values()].map(p=>{const known=[...p.states].filter(s=>s!=='待確認');return {...p,name:[...p.names].join('／'),status:known.length>1||p.names.size>1?'紀錄衝突':known[0]||'待確認'};});}
 for(const r of list){let expected=0,known=0,present=0,unknown=0;const seen=new Set();for(const p of r.people){if(seen.has(p.personId))continue;seen.add(p.personId);expected++;const key=[r.term,p.personId].join('|');if(!people.has(key))people.set(key,{personId:p.personId,term:r.term,name:p.name,role:p.role,present:0,partial:0,leave:0,absent:0,pending:0,total:0});const row=people.get(key),field={'出席':'present','部分出席':'partial','請假':'leave','缺席':'absent'}[p.status];if(field){row[field]++;row.total++;known++;confirmed++;if(['present','partial'].includes(field)){present++;arrived++;}}else{row.pending++;unknown++;pending++;if(p.status==='紀錄衝突')conflicts++;}}
 meetings.push({id:r.id,title:r.title,date:r.date,term:r.term,committee:r.committee,expected,confirmed:known,arrived:present,pending:unknown});}
 const persons=[...people.values()].map(p=>({...p,expected:p.total+p.pending,arrived:p.present+p.partial,rate:p.total?(p.present+p.partial)/p.total:null})).sort((a,b)=>a.name.localeCompare(b.name,'zh-Hant'));
 return {sessions:meetings.length,confirmed,arrived,pending,conflicts,persons,meetings:meetings.sort((a,b)=>b.date.localeCompare(a.date)),terms:[...new Set(records.map(r=>r.term))].sort(),committees:[...new Set(records.map(r=>r.committee))].sort()};
}
export function fromStudio(data){
 const source=data?.data?.schema==='meeting-studio'?data.data:data;
 if(!source||(!source.meetingName&&source.schema!=='meeting-studio'))throw Error('這不是六寶會議專案。');
 const seen=new Set(),attendance=[];for(const p of source.participants||[]){if(!p?.name)continue;const personId=String(p.directoryId||p.personId||[p.name,p.role||p.unit||''].join('|'));if(seen.has(personId))continue;seen.add(personId);attendance.push({personId,name:p.name,role:p.role||p.unit||'',status:'待確認',counted:['present','present_copy','出席','出席及副本'].includes(p.category||'present')});}
 return cleanMeeting({title:source.meetingName,date:normalizeDate(source.date),time:/^\d\d:\d\d$/.test(source.time||'')?source.time:'',term:'',committee:source.headerTitle||'',reference:source.reference||'',location:source.location||'',chair:source.chair||'',recorder:source.recorder||'',summary:'',notes:[source.reason,source.outline,source.minutesText||source.minutesBody].filter(Boolean).join('\n\n'),source:'六寶專案',bills:typeof source.subject==='string'&&source.subject.trim()&&source.subject.length<=500?[{title:source.subject}]:[],attendance});
}
export function parseCSV(value){
 const rows=[];let row=[],cell='',quoted=false;const s=value.replace(/^\uFEFF/,'');for(let i=0;i<s.length;i++){const c=s[i];if(c==='"'){if(quoted&&s[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){row.push(cell);cell='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&s[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x.trim()))rows.push(row);row=[];cell='';}else cell+=c;}if(quoted)throw Error('CSV 引號未結束。');row.push(cell);if(row.some(x=>x.trim()))rows.push(row);return rows;
}
export function importCSV(value){
 const rows=parseCSV(value),header=rows.shift()||[],groups=new Map();const read=(r,k)=>r[header.indexOf(k)]?.trim()||'';if(!header.includes('會議名稱')||!header.includes('日期'))throw Error('CSV 須有「會議名稱」與「日期」欄位。');
 for(const r of rows){const d={title:read(r,'會議名稱'),date:normalizeDate(read(r,'日期')),term:read(r,'屆次'),committee:read(r,'委員會'),reference:read(r,'字號'),location:read(r,'地點'),summary:read(r,'公開摘要'),source:'歷屆 CSV 匯入',attendance:[]};const key=[d.term,d.committee,d.date,d.title].join('|');if(!groups.has(key))groups.set(key,d);const current=groups.get(key),name=read(r,'姓名');if(name)current.attendance.push({personId:read(r,'人員識別')||name+'|'+read(r,'職稱'),name,role:read(r,'職稱'),status:read(r,'出席狀態')||'待確認',counted:read(r,'計入統計')!=='否'});}
 return [...groups.values()].map(cleanMeeting);
}
export function importJSON(value){const x=typeof value==='string'?JSON.parse(value):value;if(x?.schema==='council-meetings-export')return (x.meetings||[]).map(m=>cleanMeeting(m.data||m));if(x?.schema==='meeting-studio'||x?.data?.schema==='meeting-studio')return [fromStudio(x)];if(Array.isArray(x))return x.map(cleanMeeting);throw Error('請選擇六寶專案 JSON、議會資料備份或歷屆 CSV。');}
