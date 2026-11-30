// Default: an ephemeral real Worker runtime. Set COUNCIL_TEST_URL only to test
// an explicitly configured loopback preview, never a production site.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,createFetchMock} from 'miniflare';
import ts from 'typescript';
import vm from 'node:vm';
const base=process.env.COUNCIL_TEST_URL||'http://127.0.0.1:5200';
assert.equal(new URL(base).hostname,'127.0.0.1');
const root=fileURLToPath(new URL('../',import.meta.url));
const publication={};vm.runInNewContext(ts.transpile(await readFile(path.join(root,'app/report-publication.ts'),'utf8'),{module:ts.ModuleKind.CommonJS}),{exports:publication});
let runtime,outbound;
const oauthOrigin='https://meeting.example.chatgpt.site';
let dispatch=(url,options)=>fetch(url,options);
if(!process.env.COUNCIL_TEST_URL){
 const server=path.join(root,'dist/server');
 async function modules(dir){return (await Promise.all((await readdir(dir,{withFileTypes:true})).map(async f=>f.isDirectory()?modules(path.join(dir,f.name)):/\.(m?js)$/.test(f.name)?[{type:'ESModule',path:path.join(dir,f.name),contents:await readFile(path.join(dir,f.name),'utf8')}]:[]))).flat();}
 const all=await modules(server),entry=path.join(server,'index.js');all.sort((a,b)=>(a.path===entry?-1:b.path===entry?1:a.path.localeCompare(b.path)));
 outbound=createFetchMock();outbound.disableNetConnect();
 outbound.get('https://oauth2.googleapis.com').intercept({path:'/token',method:'POST'}).reply(200,JSON.stringify({access_token:'synthetic-access',refresh_token:'synthetic-refresh',token_type:'Bearer',expires_in:3600,scope:'openid email https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/gmail.metadata'}),{headers:{'content-type':'application/json'}});
 outbound.get('https://openidconnect.googleapis.com').intercept({path:'/v1/userinfo',method:'GET'}).reply(200,JSON.stringify({email:'ntut_sc@mail.ntut.edu.tw',email_verified:true}),{headers:{'content-type':'application/json'}});
 runtime=new Miniflare({modules:all,modulesRoot:server,compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],fetchMock:outbound,d1Databases:{DB:'council-integration'},r2Buckets:{BUCKET:'council-integration'},bindings:{PUBLIC_MEETING_REPRESENTATIVES:JSON.stringify({year:'115',meetings:[{title:'名冊同步測試會議',members:[['測試代表',''],['已停用測試姓名','']]}]}),WORKSPACE_ADMIN_EMAILS:'["author@example.invalid"]',REPORT_ADMIN_EMAILS:'["author@example.invalid"]',REPORT_REPRESENTATIVES:'[{"email":"rep@example.invalid","name":"測試代表"}]',GOOGLE_CLIENT_ID:'synthetic.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'synthetic-secret',GOOGLE_REDIRECT_URI:oauthOrigin+'/',GOOGLE_TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,7).toString('base64')},serviceBindings:{ASSETS:{disk:{path:path.join(root,'dist/client'),writable:false}}}});
 const database=await runtime.getD1Database('DB');
 for(const file of (await readdir(path.join(root,'drizzle'))).filter(f=>f.endsWith('.sql')).sort())for(const sql of (await readFile(path.join(root,'drizzle',file),'utf8')).split(';').filter(s=>s.trim()))await database.prepare(sql).run();
 // Serialize with the host's Request first so multipart boundaries are carried
 // across Node's and Miniflare's separate FormData implementations.
 dispatch=async(url,options)=>{const req=new Request(url,options);return runtime.dispatchFetch(url,{method:req.method,headers:Object.fromEntries(req.headers),body:['GET','HEAD'].includes(req.method)?undefined:await req.arrayBuffer(),redirect:'manual'});};
}
try {
const users={rep2:['qa-rep-two','rep2@example.invalid'],owner:['qa-owner','author@example.invalid'],rep:['qa-rep','rep@example.invalid'],stranger:['qa-stranger','stranger@example.invalid'],member:['qa-member','member@example.invalid']};
const headers=u=>u?{'oai-authenticated-user-id':users[u][0],'oai-authenticated-user-email':users[u][1]}:{};
async function buffered(path,options){const r=await dispatch(base+path,{...options,signal:AbortSignal.timeout(15000)});return new Response(await r.arrayBuffer(),{status:r.status,headers:r.headers});}
async function get(path,user){return buffered(path,{headers:headers(user),redirect:'manual'});}
async function post(path,data,user,origin=base){return buffered(path,{method:'POST',headers:{...headers(user),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)});}
async function mcp(name,user){const response=await post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{}}},user);assert.equal(response.status,200);return response.json();}
assert.equal((await get('/api/google/workspace-archive')).status,401);
assert.equal((await get('/api/google/workspace-archive','stranger')).status,403);
const reportForm=await get('/report','rep');
assert.equal(reportForm.status,200);
const reportMarkup=await reportForm.text();
assert.match(reportMarkup,/<option[^>]*>名冊同步測試會議<\/option>/);
assert.doesNotMatch(reportMarkup,/已停用測試姓名/);
const initialArchive=await (await get('/api/google/workspace-archive','owner')).json();
assert.equal(initialArchive.status,'ready');
assert.equal((await post('/api/google/workspace-archive?action=start',{},'owner','https://other.example')).status,403);
let state=await (await get('/api/council','owner')).json();
if(state.setup)assert.equal((await post('/api/council',{action:'setup',confirm:true,name:'測試管理員'},'owner')).status,200);
for(const path of ['/','/public','/public/attendance','/api/reports?public=1','/api/attendance'])assert.equal((await get(path)).status,200,path);
for(const path of ['/meeting','/approval','/personnel-data.js','/%70ersonnel-data.js','/index.html','/templates/minutes.docx','/api/meeting-assets/personnel-data.js','/api/meeting-assets/templates/minutes.docx','/api/report-template','/api/council','/api/files','/api/reports','/api/access'])assert.equal((await get(path)).status,401,path);
for(const path of ['/meeting','/personnel-data.js','/api/meeting-assets/personnel-data.js','/api/report-template','/api/council','/api/reports','/api/access'])assert.equal((await get(path,'stranger')).status,403,path);
assert.equal((await post('/api/council',{action:'setup',confirm:true,name:'陌生人'},'stranger')).status,403);
assert.equal((await get('/meeting','owner')).status,200);
assert.equal((await get('/api/google/schedules')).status,401);
assert.equal((await get('/api/google/schedules','stranger')).status,403);
const checkDue={action:'check_due',confirm:true};
assert.equal((await post('/api/google/schedules',checkDue)).status,401);
assert.equal((await post('/api/google/schedules',checkDue,'stranger')).status,403);
assert.equal((await post('/api/google/schedules',checkDue,'owner','https://other.example')).status,403);
const browserTick=await post('/api/google/schedules',checkDue,'owner');assert.equal(browserTick.status,200);assert.equal((await browserTick.json()).processed,0);
assert.equal((await mcp('process_scheduled_deliveries')).result.isError,true);
assert.equal((await mcp('process_scheduled_deliveries','stranger')).result.isError,true);
const emptyTick=await mcp('process_scheduled_deliveries','owner');assert.equal(JSON.parse(emptyTick.result.content[0].text).processed,0);
const scheduleState=await(await get('/api/google/schedules','owner')).json();assert.equal(scheduleState.ready,true);assert.deepEqual(scheduleState.items,[]);
const schedulerStatus=await mcp('scheduled_delivery_status','owner');assert.equal(JSON.parse(schedulerStatus.result.content[0].text).ready,true);
assert.equal((await get('/api/meeting-assets/scheduled-delivery.js')).status,401);
assert.equal((await get('/api/meeting-assets/scheduled-delivery.js','owner')).status,200);
// Council meeting publication is separate from school representative reports.
for(const path of ['/public/council','/public/council/attendance','/api/council-meetings/public','/api/council-meetings/attendance'])assert.equal((await get(path)).status,200,path);
for(const path of ['/council-meetings','/api/council-meetings','/api/meeting-assets/council-meeting-bridge.js']){assert.equal((await get(path)).status,401,path);assert.equal((await get(path,'stranger')).status,403,path);}
const councilDraft={title:'完整 Worker 議會會議',date:'2026-10-27',term:'測試屆次',committee:'議會',summary:'公開摘要',notes:'PRIVATE_COUNCIL_MINUTES',attendance:[{personId:'PRIVATE_SCHOOL_ID',name:'測試議員',role:'議員',status:'出席',counted:true}]};
let councilResult=await post('/api/council-meetings',{action:'save',data:councilDraft},'owner');assert.equal(councilResult.status,201);const councilId=(await councilResult.json()).id;
assert.equal((await post('/api/council-meetings',{action:'save',data:councilDraft},'stranger')).status,403);
assert.deepEqual(await(await get('/api/council-meetings/public')).json(),[]);
const councilPublish=(action,revision,extra={})=>post('/api/council-meetings',{action,id:councilId,revision,confirm:true,confirmer:'測試承辦',privacyConfirmed:true,publicFileIds:[],...extra},'owner');
assert.equal((await councilPublish('publish',1,{privacyConfirmed:false})).status,400);
assert.equal((await councilPublish('publish',1)).status,200);
assert.equal((await councilPublish('publish_attendance',1)).status,409);
assert.equal((await councilPublish('publish_attendance',2)).status,200);
const councilPublic=await(await get('/api/council-meetings/public')).text(),councilAttendance=await(await get('/api/council-meetings/attendance')).text();assert.ok(!councilPublic.includes('PRIVATE_'));assert.ok(!councilAttendance.includes('PRIVATE_'));assert.equal(JSON.parse(councilAttendance).confirmed,1);
assert.equal((await councilPublish('withdraw',3)).status,200);assert.deepEqual(await(await get('/api/council-meetings/public')).json(),[]);assert.equal((await(await get('/api/council-meetings/attendance')).json()).sessions,1);
assert.equal((await councilPublish('withdraw_attendance',4)).status,200);assert.equal((await(await get('/api/council-meetings/attendance')).json()).sessions,0);
assert.equal((await get('/personnel-data.js','owner')).status,200);
const privateScript=await get('/api/meeting-assets/personnel-data.js','owner');assert.equal(privateScript.status,200);assert.match(await privateScript.text(),/MeetingPersonnelDirectory/);assert.match(privateScript.headers.get('cache-control'),/no-store/);
assert.equal((await get('/api/meeting-assets/templates/minutes.docx','owner')).status,200);
if(runtime){
 // Exercise the complete deployed router, not just the Google module. Only
 // synthetic credentials and intercepted provider responses are used here.
 const oauthGet=(path,user='owner',cookie='')=>dispatch(oauthOrigin+path,{headers:{...headers(user),...(cookie?{cookie}:{})},redirect:'manual'});
 assert.equal((await oauthGet('/api/google/connect',null)).status,401);
 assert.equal((await oauthGet('/api/google/connect','stranger')).status,403);
 async function beginOAuth(){const response=await oauthGet('/api/google/connect');assert.equal(response.status,303);const target=new URL(response.headers.get('location'));assert.equal(target.origin,'https://accounts.google.com');assert.equal(target.searchParams.get('redirect_uri'),oauthOrigin+'/');return {state:target.searchParams.get('state'),cookie:response.headers.get('set-cookie').split(';')[0]};}
 const cancelled=await beginOAuth();
 let result=await oauthGet('/?error=access_denied&state='+cancelled.state,'owner',cancelled.cookie);
 assert.equal(result.status,303,'Root OAuth cancellation must not be served as an asset');
 let location=new URL(result.headers.get('location'));assert.equal(location.pathname,'/meeting');assert.equal(location.searchParams.get('google_error'),'GOOGLE_AUTH_CANCELLED');
 const flow=await beginOAuth(),callback='/?code=synthetic-code&state='+flow.state;
 assert.equal((await oauthGet(callback,'stranger',flow.cookie)).status,403);
 result=await oauthGet(callback,'owner',flow.cookie);
 assert.equal(result.status,303,'Root OAuth success must reach the token exchange');
 location=new URL(result.headers.get('location'));assert.equal(location.pathname,'/meeting');assert.equal(location.search,'?google=connected');assert.match(result.headers.get('set-cookie'),/Max-Age=0/);
 assert.doesNotMatch(result.headers.get('location'),/synthetic|code=|state=/);
 const connection=await(await oauthGet('/api/google/status')).json();assert.equal(connection.connected,true);assert.equal(connection.registryReady,true);assert.equal(connection.cloudReady,true);assert.equal(connection.historyReady,true);
 result=await oauthGet(callback,'owner',flow.cookie);assert.equal(new URL(result.headers.get('location')).searchParams.get('google_error'),'OAUTH_STATE_INVALID');
 result=await oauthGet('/api/google/callback?error=access_denied&state=invalid');assert.equal(result.status,303);assert.equal(new URL(result.headers.get('location')).pathname,'/meeting');
 outbound.assertNoPendingInterceptors();
}
assert.equal((await get('/api/report-template','rep')).status,200,'Representatives can export their report without being council members');
assert.equal((await get('/api/meeting-assets/personnel-data.js','rep')).status,403);
assert.equal((await post('/api/access',{email:users.rep[1],name:'測試代表',active:true},'owner')).status,200);
assert.equal((await get('/meeting','rep')).status,403,'Representative role alone does not grant staff access');
assert.equal((await get('/api/access','rep')).status,403);
state=await (await get('/api/council','owner')).json();
if(!state.workspace.invitations.some(x=>x.email===users.member[1])&&!state.workspace.members.some(x=>x.id===users.member[0]))assert.equal((await post('/api/council',{action:'invite',email:users.member[1],name:'測試議員',roles:['member'],revision:state.workspaceRevision},'owner')).status,200);
assert.equal((await get('/approval','member')).status,200,'Invited user may accept their invitation');
const pending=await (await get('/api/council','member')).json();
if(pending.pending)assert.equal((await post('/api/council',{action:'join'},'member')).status,200);
assert.equal((await get('/meeting','member')).status,200);
const report={version:2,title:'測試回報',date:'2026-10-22',status:'草稿',cases:[],representatives:[{name:'測試代表',attendance:'全程'}],summary:'PUBLIC_SUMMARY',contactInfo:'PRIVATE_CONTACT',rightsSummary:'測試摘要'};
assert.equal((await post('/api/reports',report,'rep','https://external.example')).status,403);
const created=await post('/api/reports',report,'rep');assert.equal(created.status,200,await created.clone().text());const {id}=await created.json();
const mine=await (await get('/api/reports','rep')).json();assert.ok(mine.some(x=>x.id===id));
assert.ok(!(await (await get('/api/reports','owner')).json()).some(x=>x.id===id));
assert.equal((await post('/api/reports',{...report,id},'owner')).status,403);
let publicRows=await (await get('/api/reports?public=1')).json();assert.ok(!publicRows.some(x=>x.id===id));
const published={...mine.find(x=>x.id===id),status:'已提交',name:'測試代表',filledDate:'2026-10-22',submitterConfirm:'測試代表',submitterDate:'2026-10-22',coConfirm:'無其他代表',publish:true,publishState:'已公開',visibility:'可公開',visibilityConfirmed:true,visibilityConfirmer:'測試代表',publisher:'測試代表',meetingType:'測試委員會',session:'測試一次',attendancePublic:true,attendanceConfirmed:true,attendanceConfirmer:'測試代表'};
const pendingReport=publication.reportForSave({...published,publish:false,publishState:'待發布'});
assert.equal((await post('/api/reports',pendingReport,'rep')).status,200);
assert.ok(!(await (await get('/api/reports?public=1')).json()).some(x=>x.id===id),'Submitting alone keeps the report private');
const saved=await post('/api/reports',publication.reportForSave({...pendingReport,publishState:'已公開'}),'rep');assert.equal(saved.status,200,await saved.clone().text());
publicRows=await (await get('/api/reports?public=1')).json();const summary=publicRows.find(x=>x.id===id);assert.equal(summary.summary,'PUBLIC_SUMMARY');assert.ok(!('contactInfo' in summary));assert.ok(!('files' in summary));
assert.ok((await (await get('/api/attendance')).json()).confirmed>=1);
assert.equal((await post('/api/reports',publication.reportForSave({...published,publishState:'待發布'}),'rep')).status,200);
assert.ok(!(await (await get('/api/reports?public=1')).json()).some(x=>x.id===id),'Returning to pending withdraws the summary');
assert.equal((await post('/api/reports',publication.reportForSave({...published,publish:false,publishState:'待發布'},true,true),'rep')).status,200);
assert.ok((await (await get('/api/reports?public=1')).json()).some(x=>x.id===id),'The explicit publish action restores the summary');
// A shared session is discoverable without exposing another person's draft.
if(runtime){
 const endpoint='/api/reports',sessions=endpoint+'?view=sessions',publicGroups=endpoint+'?public=1&grouped=1';
 assert.equal((await get(sessions)).status,401);
 assert.equal((await get(sessions,'stranger')).status,403);
 assert.equal((await post('/api/access',{email:users.rep2[1],name:'第二代表',active:true},'owner')).status,200);
 const before=await (await get(sessions,'rep2')).json();
 assert.ok(!before.some(s=>s.title===report.title),'Legacy private titles stay private');
 const input={...report,title:'同場測試',individualReport:true,name:'冒用姓名',status:'草稿',cases:[],start:'13:00',rightsSummary:'DRAFT_ONLY',meetingType:'委員會',session:'第一次'};
 const simultaneous=await Promise.all([post(endpoint,input,'rep'),post(endpoint,input,'rep')]);
 assert.deepEqual(simultaneous.map(r=>r.status).sort(),[200,409]);
 const own=await simultaneous.find(r=>r.status===200).json();
 const grouped=async user=>(await (await get(sessions,user)).json()).find(g=>g.id===own.sharedSessionId);
 const discover=await grouped('rep2');
 assert.equal(discover.mineId,'');assert.equal(discover.submitted,0);assert.equal(discover.entries.length,0);
 assert.doesNotMatch(JSON.stringify(discover),/DRAFT_ONLY|PRIVATE_CONTACT/);
 assert.equal((await grouped('owner')).entries.length,0);
 const first=await post(endpoint,{...input,...own,...{status:'已提交',submitterConfirm:'測試代表',submitterDate:input.date,coConfirm:'本人獨立填報',rightsSummary:'INTERNAL_FIRST',cases:[{title:'測試議案',decision:'測試決議'}]}},'rep');
 assert.equal(first.status,200,await first.clone().text());
 const latest=await first.json();
 assert.equal((await post(endpoint,{...input,...own},'rep')).status,409,'Old draft cannot overwrite submitted data');
 assert.equal((await post(endpoint,{...input,...latest},'rep2')).status,403);
 const two={...input,sharedSessionId:own.sharedSessionId,name:'第二代表',status:'已提交',submitterConfirm:'第二代表',submitterDate:input.date,coConfirm:'本人獨立填報',rightsSummary:'INTERNAL_SECOND'};
 const joined=await post(endpoint,two,'rep2');
 assert.equal(joined.status,200,await joined.clone().text());
 const second=await joined.json();assert.notEqual(own.id,second.id);
 const managed=await grouped('owner');assert.equal(managed.submitted,2);
 assert.deepEqual(managed.entries.map(e=>e.name).sort(),['測試代表','第二代表'].sort());
 assert.equal(managed.entries.find(e=>e.name==='測試代表').cases[0].decision,'測試決議');
 assert.equal((await grouped('rep2')).entries.length,0);
 const publish=async(body,owner,receipt,summary)=>post(endpoint,{...body,...receipt,status:'已提交',publish:true,summary,visibility:'可公開',visibilityConfirmed:true,publishState:'已公開',visibilityConfirmer:'測試代表',publisher:'測試代表',submitterConfirm:'測試代表',submitterDate:input.date},owner);
 const p1=await publish(input,'rep',latest,'PUBLIC_FIRST');assert.equal(p1.status,200,await p1.clone().text());
 const afterFirst=await (await get(publicGroups)).json(),groupId='session-'+own.sharedSessionId;
 assert.deepEqual(afterFirst.find(g=>g.id===groupId).summaries,['PUBLIC_FIRST']);
 assert.doesNotMatch(JSON.stringify(afterFirst),/INTERNAL_FIRST|INTERNAL_SECOND|PRIVATE_CONTACT/);
 const p2=await publish(two,'rep2',second,'PUBLIC_SECOND');assert.equal(p2.status,200,await p2.clone().text());
 const g=(await (await get(publicGroups)).json()).find(g=>g.id===groupId);
 assert.deepEqual(g.summaries.sort(),['PUBLIC_FIRST','PUBLIC_SECOND']);
 assert.equal((await post(endpoint,{...two,...await p2.json(),publish:false,publishState:'待發布'},'rep2')).status,200);
 assert.deepEqual((await (await get(publicGroups)).json()).find(g=>g.id===groupId).summaries,['PUBLIC_FIRST']);
 const other=await post(endpoint,{...input,start:'15:00'},'rep');
 assert.equal(other.status,200,await other.clone().text());assert.notEqual((await other.json()).sharedSessionId,own.sharedSessionId);
}
const form=new FormData();form.append('file',new File(['LOCAL_PRIVATE_ATTACHMENT'],'測試資料.txt',{type:'text/plain'}));
const upload=await dispatch(base+'/api/files',{method:'POST',headers:{...headers('rep'),Origin:base},body:form});assert.equal(upload.status,200);const file=await upload.json();
assert.equal((await get('/api/files?id='+file.id,'rep')).status,200);assert.equal((await get('/api/files?id='+file.id,'owner')).status,404);
// Public contact methods are distinct from login accounts and never grant report access.
assert.equal((await get('/public/representatives')).status,200);
assert.equal((await get('/api/representative-contacts')).status,401);
assert.equal((await get('/api/representative-contacts','stranger')).status,403);
let contactPublic=await(await get('/api/representative-contacts?public=1')).text();assert.ok(!contactPublic.includes(users.rep[1]));
const contact={role:'測試學生代表',contactEmail:'public-contact@example.invalid',phone:'02-1234-5678',otherContact:'LINE：synthetic-contact',email:'PRIVATE_LOGIN',studentId:'PRIVATE_STUDENT_ID'};
const contactSave=(revision,who='rep',patch={},origin=base)=>post('/api/representative-contacts',{email:users.rep[1],revision,contact,...patch},who,origin);
assert.equal((await contactSave(0,null)).status,401);
assert.equal((await contactSave(0,'stranger')).status,403);
assert.equal((await contactSave(0,'rep',{},'https://other.example')).status,403);
assert.equal((await contactSave(0,'rep',{email:users.owner[1]})).status,403);
assert.equal((await contactSave(0,'owner',{email:'unknown@example.invalid'})).status,403);
assert.equal((await contactSave(0,'rep',{contact:{contactEmail:'invalid'}})).status,400);
assert.equal((await contactSave(0)).status,200);
const ownContact=await(await get('/api/representative-contacts','rep')).json();assert.equal(ownContact.profiles.length,1);assert.equal(ownContact.profiles[0].email,users.rep[1]);assert.equal(ownContact.profiles[0].revision,1);
assert.equal((await contactSave(0)).status,409);
assert.equal((await contactSave(1,'owner')).status,200);
contactPublic=await(await get('/api/representative-contacts?public=1')).text();assert.ok(contactPublic.includes('public-contact@example.invalid'));assert.ok(contactPublic.includes('synthetic-contact'));assert.ok(!contactPublic.includes(users.rep[1]));assert.ok(!contactPublic.includes('PRIVATE_'));assert.ok(!contactPublic.includes('revision'));
assert.equal((await contactSave(2,'rep',{contact:{}})).status,200);assert.ok(!(await(await get('/api/representative-contacts?public=1')).text()).includes('public-contact@example.invalid'));
assert.equal((await contactSave(3)).status,200);
assert.equal((await post('/api/access',{email:users.rep[1],name:'測試代表',active:false},'owner')).status,200);
assert.equal((await get('/api/representative-contacts','rep')).status,403);
assert.ok(!(await(await get('/api/representative-contacts?public=1')).text()).includes('public-contact@example.invalid'));
assert.equal((await get('/api/reports','rep')).status,403);assert.equal((await get('/api/files?id='+file.id,'rep')).status,403);
console.log('PASS: built Worker public/private routes, Google OAuth root callback and cancellation, setup authorization, invitations, report isolation, publication, attendance, attachment ownership and revocation. No external mail or Google writes.');
} finally { await runtime?.dispose(); await outbound?.close(); }
