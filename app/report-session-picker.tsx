'use client';
import {useEffect,useState} from 'react';
import type {Data} from './report-model';

export default function ReportSessionPicker({admin,busy,currentId,refreshToken,onOpen}:{admin:boolean;busy:boolean;currentId:string;refreshToken:number;onOpen:(s:Data)=>void}){
 const [sessions,setSessions]=useState<Data[]>([]),[selected,select]=useState(''),[error,setError]=useState(''),[refresh,again]=useState(0),[loading,setLoading]=useState(true);
 useEffect(()=>{const request=new AbortController();setLoading(true);setError('');
  fetch('/api/reports?view=sessions',{cache:'no-store',signal:request.signal})
   .then(async r=>{if(!r.ok)throw Error('場次讀取失敗，請重新整理。');return r.json() as Promise<Data[]>;})
   .then((rows:Data[])=>{if(!request.signal.aborted)setSessions(rows);})
   .catch(e=>{if(!request.signal.aborted)setError(e.message);})
   .finally(()=>{if(!request.signal.aborted)setLoading(false);});
  return ()=>request.abort();
 },[refresh,refreshToken]);
 const chosen=sessions.find(s=>s.id===(selected||currentId));
 return <section className="card"><div className="cardheading"><div><h2>同場會議填報</h2><p>選擇場次填寫自己的回報。首次填報新場次時，直接填寫下方會議資料並儲存，其他代表即可選用。</p></div><button disabled={busy||loading} onClick={()=>again(n=>n+1)}>重新整理場次</button></div>
 {error&&<p className="message" role="alert">{error}</p>}
 <div className="fields"><label className="field span2"><span>共享會議場次</span><select value={selected||currentId} disabled={busy||loading} onChange={e=>select(e.target.value)}><option value="">選擇已建立的場次</option>{sessions.map(s=><option key={s.id} value={s.id}>{[s.date,s.start,s.title,s.session].filter(Boolean).join(' · ')}{s.mineId?'（本人'+s.mineStatus+'）':''}</option>)}</select></label></div>
 {!sessions.length&&!loading&&!error&&<p className="hint">目前沒有共享場次。</p>}
 {chosen&&<><div className="toolactions"><button className="primary" disabled={busy} onClick={()=>onOpen(chosen)}>{chosen.mineId?'載入我的回報':'填寫我的回報'}</button><span>已提交 {chosen.submitted} 份個人回報</span></div>
 {admin&&<section><h3>場次彙整</h3>{chosen.entries.length?chosen.entries.map((entry:Data,i:number)=><article className="repeat" key={i}><h4>{entry.name} · {entry.reportType}</h4><p className="preserve">{entry.summary}</p>{entry.cases.map((c:Data,j:number)=><div key={j}><b>{c.title}</b>{c.impact&&<p>學生影響：{c.impact}</p>}{c.decision&&<p>會議結果：{c.decision}</p>}{c.nextAction&&<p>下一步：{c.nextAction}</p>}</div>)}</article>):<p>目前尚無已提交的回報。</p>}</section>}</>}
 <button className="outlined" disabled={busy} onClick={()=>onOpen({})}>新建場次回報</button></section>;
}
