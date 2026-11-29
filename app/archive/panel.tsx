'use client';
import {useEffect,useState} from 'react';

type Status={status:'ready'|'running'|'completed';items:number;at:string;folder:string};
const endpoint='/api/google/workspace-archive';
async function read(action?:string):Promise<Status>{
 const response=await fetch(action?endpoint+'?action='+action:endpoint,{method:action?'POST':'GET',cache:'no-store'});
 const data=await response.json().catch(()=>({})) as Partial<Status>&{message?:string;error?:string};
 if(!response.ok)throw Error(data.message||data.error||'請以議會管理員帳號登入後開啟歸檔。');
 if(!data.status||typeof data.items!=='number'||typeof data.at!=='string'||typeof data.folder!=='string')throw Error('歸檔狀態暫時無法讀取。');
 return {status:data.status,items:data.items,at:data.at,folder:data.folder};
}

export default function ArchivePanel(){
 const [state,setState]=useState<Status|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{read().then(setState).catch(e=>setMessage(e.message));},[]);
 async function run(){
   setBusy(true);setMessage('');
   try{
     let s=await read(state?.status==='running'?'continue':'start');
     setState(s);
     while(s.status==='running'){s=await read('continue');setState(s);}
   }catch(e){setMessage(e instanceof Error?e.message:'歸檔中斷，可重新開啟本頁繼續。');}
   finally{setBusy(false);}
 }
 return <section className="card"><h2>全站業務資料歸檔</h2><p>含雲端回報、議會會議、名單、簽核、字號、排程與已上傳附件。完成後可在批次資料夾開啟歸檔清冊。歸檔期間請保持此頁開啟，中斷後可接續。</p>
 {message&&<p role="alert">{message}</p>}{state&&<p role="status">{state.status==='completed'?'最近一批歸檔完成':state.status==='running'?'本批歸檔進行中':'尚未執行全站歸檔'}{state.at&&' · '+new Date(state.at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})}{state.at&&' · 已核對 '+state.items+' 個檔案'}</p>}
 <div className="toolactions">{state&&<button disabled={busy} onClick={run}>{busy?'歸檔中…':state.status==='running'?'繼續歸檔':'建立本次歸檔'}</button>}{state?.folder&&<a href={state.folder} target="_blank" rel="noreferrer">開啟批次資料夾</a>}<a href="/meeting">管理學校 Google 授權</a></div></section>;
}
