'use client';
import {useState,useEffect,useRef} from 'react';
import type {Data} from './report-model';
export function AttendancePanel({mine=false}:{mine?:boolean}){
 const [data,D]=useState<Data|null>(null),[error,E]=useState(''),[type,T]=useState('全部'),[personSearch,S]=useState(''),[loading,L]=useState(false),requestSequence=useRef(0);
 async function refresh(){const sequence=++requestSequence.current;L(true);E('');try{const r=await fetch('/api/attendance'+(mine?'?mine=1':''),{cache:'no-store'}),result:any=await r.json();if(!r.ok)throw Error(result.error);if(sequence===requestSequence.current)D(result);}catch(e:any){if(sequence===requestSequence.current)E(e.message||'無法取得統計，請重試。');}finally{if(sequence===requestSequence.current)L(false);}}
 useEffect(()=>{refresh();},[mine]);
 const rate=(a:number,b:number)=>b?(a/b*100).toFixed(1)+'%':'—',rows=(data?.meetings||[]).filter((r:Data)=>type==='全部'||r.meetingType===type),persons=(data?.persons||[]).filter((p:Data)=>p.name.includes(personSearch.trim()));
 return <section className="card"><div className="cardheading"><div><h2>{mine?'我的回報：個人出席率':'代表個人出席率'}</h2><p>{mine?'依本人已提交回報，逐位代表計算，與對外公開資料分開。':'逐位代表計算，僅納入已確認並明確同意公開的出席紀錄；非校方認證統計。'}</p></div><button onClick={refresh} disabled={loading}>{loading?'更新中…':'重新整理'}</button></div>
 {error&&<div className="message" role="alert">{error}{data&&'（下方保留上次成功資料）'}</div>}
 {data&&<><div className="statcards"><div><small>已回報場次</small><b>{data.sessions}</b></div><div><small>統計人數</small><b>{data.persons.length}</b></div><div><small>已確認人次</small><b>{data.confirmed}</b></div><div><small>待確認／衝突</small><b>{data.pending+data.conflicts}</b></div></div>
 <p className="hint">每位代表的個人出席率＝本人（全程＋部分出席）÷本人（全程＋部分＋請假＋缺席）。請假列入分母；未確認及衝突紀錄暫不計入。應出席場次包含待確認場次，百分比只使用已確認場次。同場同人不重複計算；未公開或未回報的場次不在統計範圍。</p>
 <label className="field"><span>搜尋代表姓名</span><input value={personSearch} onChange={e=>S(e.target.value)} placeholder="輸入姓名查看個人出席率"/></label>
 {persons.length?<div className="tablewrap"><table className="stats-table"><thead><tr>{['代表','應出席場次','全程','部分','請假','缺席','已確認場次','待確認／衝突','個人出席率'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{persons.map((p:Data)=><tr key={p.name}><td><a href={'/public/representatives?name='+encodeURIComponent(p.name)}>{p.name} ↗</a></td><td>{p.expected}</td><td>{p.full}</td><td>{p.partial}</td><td>{p.leave}</td><td>{p.absent}</td><td>{p.total}</td><td>{p.pending+p.conflicts}</td><td>{rate(p.full+p.partial,p.total)}</td></tr>)}</tbody></table></div>:<div className="empty"><h3>{personSearch?'沒有符合的代表':'目前沒有可計算的出席紀錄'}</h3><p>{personSearch?'請調整姓名搜尋條件。':'填寫實際出席並完成確認後，再選擇是否公開統計。'}</p></div>}
 <div className="trackfilters"><b>各場會議人數明細</b><select aria-label="篩選場次明細的會議類別" value={type} onChange={e=>T(e.target.value)}><option>全部</option>{[...new Set((data.meetings||[]).map((r:Data)=>String(r.meetingType)))].map(x=><option key={String(x)}>{String(x)}</option>)}</select></div><p className="hint">此類別選單只篩選下方場次明細；上方個人出席率依全部已納入紀錄計算。</p><div className="tablewrap"><table className="stats-table"><thead><tr>{['日期','會議','出席／已確認人數'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{rows.map((r:Data,i:number)=><tr key={i}><td>{r.date}</td><td>{r.title}</td><td>{r.arrived}／{r.confirmed}</td></tr>)}</tbody></table></div></>}
 </section>;
}
