import {scheduledMail} from './scheduled-mail.mjs';
const tools=[
 {name:'scheduled_delivery_status',description:'查閱自己議會工作台的排程寄送狀態；不會寄信。',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true}},
 {name:'process_scheduled_deliveries',description:'執行自己已在議會工作台明確確認、且時間已到的待寄郵件。每次最多處理一筆，不接受收件人、內容或時間參數；結果不明不重寄。',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true}}
];
export async function handleScheduleMcp(request,env){
 const headers={'Cache-Control':'private, no-store','Content-Type':'application/json'};
 if(request.method!=='POST')return new Response('Method not allowed',{status:405,headers});
 if(request.headers.has('origin')&&request.headers.get('origin')!==new URL(request.url).origin)return new Response('Forbidden',{status:403,headers});
 let rpc;try{const text=await request.text();if(text.length>16000)throw Error();rpc=JSON.parse(text);}catch{return Response.json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid request'}},{status:400,headers});}
 const reply=result=>Response.json({jsonrpc:'2.0',id:rpc.id??null,result},{headers});
 if(rpc.method==='server/discover')return reply({supportedVersions:['2026-07-28'],capabilities:{tools:{}}});
 if(rpc.method==='tools/list')return reply({tools});
 if(rpc.method==='notifications/initialized')return new Response(null,{status:202,headers});
 if(rpc.method==='initialize')return reply({protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'ntut-scheduled-mail',version:'1.0.0'}});
 if(rpc.method!=='tools/call')return Response.json({jsonrpc:'2.0',id:rpc.id??null,error:{code:-32601,message:'Method not found'}},{headers});
 try{
  if(!rpc.params||!tools.some(t=>t.name===rpc.params.name)||Object.keys(rpc.params.arguments||{}).length)throw Error('Unknown tool or arguments');
  const result=rpc.params.name==='process_scheduled_deliveries'?await scheduledMail.process(request,env):await scheduledMail.list(request,env);
  // Cloud tasks need counts and readiness, not private recipients or attachments.
  const safe=rpc.params.name==='scheduled_delivery_status'?{ready:result.ready,lastRunAt:result.lastRunAt,counts:result.items.reduce((counts,item)=>({...counts,[item.status]:(counts[item.status]||0)+1}),{})}:result;
  return reply({content:[{type:'text',text:JSON.stringify(safe)}]});
 }catch(error){return reply({isError:true,content:[{type:'text',text:JSON.stringify({error:error.code||'SCHEDULE_RUN_FAILED',message:error.code?error.message:'排程操作未完成，請查看網站狀態。'})}]});}
}
