'use client';
import {useId,useState} from 'react';

export type ChoiceGroup={label:string;values:string[]};
export function choiceGroups(values:string[],preferred:string[],first:string,rest:string):ChoiceGroup[]{
 const top=new Set(preferred);
 return [{label:first,values:values.filter(v=>top.has(v))},{label:rest,values:values.filter(v=>!top.has(v))}].filter(g=>g.values.length);
}

export default function RosterChoice({label,value,groups,onChange,locked=false}:{label:string;value:string;groups:ChoiceGroup[];onChange:(v:string)=>void;locked?:boolean}){
 const id=useId(),[other,setOther]=useState(false);
 const known=groups.some(g=>g.values.includes(value));
 const custom=!locked&&!known&&(other||!!value);
 return <div className="field roster-choice"><label htmlFor={id}>{label}</label>
 <select id={id} disabled={locked} value={locked?value:custom?'__other':value} onChange={e=>{
   const next=e.target.value;setOther(next==='__other');onChange(next==='__other'?'':next);
 }}>
 {locked?<option value={value}>{value||'未填寫'}</option>:<>
 <option value="">請選擇</option>
 {groups.map(g=>groups.length>1?<optgroup key={g.label} label={g.label}>{g.values.map(v=><option key={v}>{v}</option>)}</optgroup>:g.values.map(v=><option key={v}>{v}</option>))}
 <option value="__other">其他／自行輸入</option></>}
 </select>
 {custom&&<input aria-label={label+'（自行輸入）'} value={value} onChange={e=>onChange(e.target.value)}/>}
 </div>;
}
