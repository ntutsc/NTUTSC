'use client';
import {BILL_STAGES} from '../../lib/council-bills.mjs';
type Bill={title:string;number:string;stage:string;decision:string;publish:boolean};
export default function BillEditor({bills,disabled,onChange}:{bills:Bill[];disabled:boolean;onChange:(bills:Bill[])=>void}){
  const change=(i:number,update:Partial<Bill>)=>onChange(bills.map((bill,j)=>i===j?{...bill,...update}:bill));
  return <section className="card"><h2>本次會議議案</h2><p>勾選要公開的議案，儲存草稿後，到下方確認並公開議會會議資訊。</p>
    {bills.map((b,i)=><fieldset disabled={disabled} key={i}><legend>議案 {i+1}</legend><div className="fields">
      <label className="field"><span>案號</span><input value={b.number} maxLength={100} onChange={e=>change(i,{number:e.target.value})}/></label>
      <label className="field"><span>審議狀態</span><select value={b.stage} onChange={e=>change(i,{stage:e.target.value})}>{BILL_STAGES.map(s=><option key={s}>{s}</option>)}</select></label>
      <label className="field span2"><span>案由</span><input value={b.title} maxLength={500} onChange={e=>change(i,{title:e.target.value})}/></label>
      <label className="field span2"><span>決議</span><textarea value={b.decision} maxLength={5000} onChange={e=>change(i,{decision:e.target.value})}/></label></div>
      <label className="check"><input type="checkbox" checked={b.publish} onChange={e=>change(i,{publish:e.target.checked})}/>隨會議公開本案的案由、案號、狀態與決議</label>
      <button onClick={()=>onChange(bills.filter((_,j)=>i!==j))}>移除議案</button></fieldset>)}
    <button disabled={disabled||bills.length>=100} onClick={()=>onChange([...bills,{title:'',number:'',stage:'待審議',decision:'',publish:false}])}>新增議案</button>
  </section>;
}
