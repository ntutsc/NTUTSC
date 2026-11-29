'use client';
import {useState} from 'react';
import type {MeetingRoster} from './roster';

export default function RosterSearch({roster}:{roster:MeetingRoster}){
  const [query,setQuery]=useState('');
  const words=query.normalize('NFKC').trim().split(/\s+/);
  const found=roster.meetings.filter(m=>{
    const text=[m.title,...m.members.map(([name])=>name)].join(' ').normalize('NFKC');
    return words.every(word=>text.includes(word));
  });
  return <>
    <div className="public-controls"><label className="field"><span>搜尋會議或代表姓名</span><input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="例如：校務會議"/></label></div>
    <p role="status">{roster.year} 學年度 · {query.trim()?'符合條件 '+found.length+' 項，共 '+roster.meetings.length+' 項':'共 '+roster.meetings.length+' 項會議與委員會'} </p>
    {found.length===0&&<p>查無符合條件的會議，請更換會議名稱或代表姓名。</p>}
    <div className="publicgrid">{found.map(m=><article className="card" key={m.title}>
      <h2>{m.title}</h2>{m.note&&<p>{m.note}</p>}
      <ul>{m.members.map(([name,note])=><li key={name}><a href={'/public/representatives?name='+encodeURIComponent(name)}>{name}</a>{note&&'（'+note+'）'}</li>)}</ul>
    </article>)}</div>
  </>;
}
