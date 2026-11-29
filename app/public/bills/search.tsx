'use client';
import {useEffect,useState} from 'react';
import {BILL_STAGES} from '../../../lib/council-bills.mjs';
type Meeting={id:string;title:string;reference:string;date:string;committee:string;term:string;bills?:{title:string;number:string;stage:string;decision:string}[]};
export default function BillSearch(){
  const [meetings,setMeetings]=useState<Meeting[]>([]),[query,setQuery]=useState(''),[stage,setStage]=useState(''),[committee,setCommittee]=useState('');
  const [status,setStatus]=useState('loading'),[attempt,setAttempt]=useState(0);
  useEffect(()=>{const controller=new AbortController();setStatus('loading');
    fetch('/api/council-meetings/public',{cache:'no-store',signal:controller.signal}).then(async r=>{if(!r.ok)throw Error();const data=await r.json() as Meeting[];setMeetings(data);setStatus('ready');}).catch(()=>{if(!controller.signal.aborted)setStatus('error');});
    return ()=>controller.abort();
  },[attempt]);
  const all=meetings.flatMap(m=>(m.bills||[]).map((b,i)=>({m,b,i})));
  const keywords=query.trim().normalize('NFKC').toLowerCase().split(/\s+/);
  const matches=all.filter(({m,b})=>{const text=[m.title,m.reference,m.term,m.committee,b.title,b.number,b.decision].join(' ').normalize('NFKC').toLowerCase();return (!stage||stage===b.stage)&&(!committee||committee===m.committee)&&keywords.every(k=>text.includes(k));});
  return <><div className="public-controls"><label className="field"><span>關鍵字</span><input type="search" placeholder="案號、案由、會議名稱或決議" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <label className="field"><span>委員會</span><select value={committee} onChange={e=>setCommittee(e.target.value)}><option value="">全部委員會</option>{[...new Set(all.map(x=>x.m.committee))].sort().map(s=><option key={s}>{s}</option>)}</select></label>
    <label className="field"><span>審議狀態</span><select value={stage} onChange={e=>setStage(e.target.value)}><option value="">全部狀態</option>{BILL_STAGES.map(s=><option key={s}>{s}</option>)}</select></label></div>
    {status==='loading'?<p role="status">正在讀取公開議案…</p>:status==='error'?<div role="alert">暫時無法取得議案。 <button onClick={()=>setAttempt(attempt+1)}>重新讀取</button></div>:<><p role="status">{!all.length?'目前尚無已公開的議案。':matches.length?'找到 '+matches.length+' 件議案':'沒有符合條件的議案。'}</p>
    {matches.map(({m,b,i})=><article className="card" key={m.id+'-'+i}><p>{m.date} · {m.committee} · {b.stage}</p><h2>{b.number&&b.number+'　'}{b.title}</h2>{b.decision&&<p style={{whiteSpace:'pre-wrap'}}>決議　{b.decision}</p>}<a href={'/public/council#meeting-'+encodeURIComponent(m.id)}>{m.title}</a></article>)}</>}
  </>;
}
