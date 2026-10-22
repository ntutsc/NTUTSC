import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '../../chatgpt-auth';
import {canRead,memberOf,verifyDocument} from '../../../lib/council/workflow.mjs';
import {stampPdf} from '../../../lib/council/pdf-tools.mjs';
export const dynamic='force-dynamic';
export async function GET(request:Request){try{
 const u=await getChatGPTUser();if(!u)return new Response('請先登入',{status:401});
 const url=new URL(request.url),id=url.searchParams.get('id'),key=url.searchParams.get('key');
 if(!env.DB||!env.BUCKET||!id||!key)return new Response('找不到附件',{status:404});
 const w=await env.DB.prepare('SELECT data FROM workspace WHERE id=?').bind('council').first<{data:string}>(),r=await env.DB.prepare('SELECT data FROM documents WHERE id=?').bind(id).first<{data:string}>();
 const m=w?memberOf(JSON.parse(w.data),u.userId):null,d=r?JSON.parse(r.data):null;
 if(!m||!d||!canRead(d,m))return new Response('無權存取',{status:403});
 const f=[...d.payload.attachments,...d.versions.flatMap((v:any)=>v.payload.attachments||[])].find((x:any)=>x.key===key);
 if(!f)return new Response('找不到附件',{status:404});const object=await env.BUCKET.get(key);if(!object)return new Response('找不到附件',{status:404});
 const pdf=/\.pdf$/i.test(f.name),signed=url.searchParams.get('signed')==='1';let body:any=object.body,name=f.name;
 if(signed){if(!pdf||!d.payload.attachments.some((x:any)=>x.key===key))return new Response('只有目前版本的 PDF 可匯出核章本',{status:400});if(!await verifyDocument(d))return new Response('文件歷程校驗失敗，未匯出核章本',{status:409});body=await stampPdf(await object.arrayBuffer(),d,key);name=name.replace(/\.pdf$/i,'_已核章.pdf');}
 const inline=url.searchParams.get('inline')==='1'&&pdf;
 return new Response(body,{headers:{'Content-Type':pdf?'application/pdf':'application/octet-stream','Content-Disposition':`${inline?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 }catch(e:any){return new Response(e.status?e.message:'文件暫時無法開啟，請稍後重試。',{status:e.status||500});}}
