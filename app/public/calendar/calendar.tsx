'use client';
import {useState} from 'react';
export default function Calendar({id}:{id:string}){
 const [day,setDay]=useState(''),[mode,setMode]=useState('AGENDA');
 const params=new URLSearchParams({src:id,ctz:'Asia/Taipei',hl:'zh_TW',mode,showTitle:'0',showPrint:'0',showCalendars:'0',wkst:'1'});
 if(day&&/^\d{4}-\d\d-\d\d$/.test(day)){
   const end=new Date(day+'T00:00:00Z');end.setUTCDate(end.getUTCDate()+30);
   params.set('dates',day.replaceAll('-','')+'/'+end.toISOString().slice(0,10).replaceAll('-',''));
 }
 const url='https://calendar.google.com/calendar/embed?'+params;
 return <section className="card"><div className="public-controls">
   <label className="field"><span>查詢起日</span><input type="date" value={day} onChange={e=>setDay(e.target.value)}/></label>
   <label className="field"><span>顯示方式</span><select value={mode} onChange={e=>setMode(e.target.value)}><option value="AGENDA">行程表</option><option value="MONTH">月曆</option></select></label>
   <button onClick={()=>setDay('')} disabled={!day}>回到今天</button>
   <a href={url} target="_blank" rel="noreferrer">在 Google 日曆開啟</a></div>
   <iframe title="議會公開會議日曆（臺灣時間）" src={url} style={{width:'100%',height:'min(70vh,720px)',minHeight:390,border:0}}/>
 </section>;
}
