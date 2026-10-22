// Run only against a fresh built Worker on 127.0.0.1. These headers emulate
// Sites' trusted dispatch identity at the isolated local Worker boundary.
import assert from 'node:assert/strict';
import {verifyDocument} from '../lib/council/workflow.mjs';
const base=process.env.COUNCIL_TEST_URL||'http://127.0.0.1:5199'; assert.equal(new URL(base).hostname,'127.0.0.1','Integration tests are restricted to loopback.');
const A={id:'qa-author',email:'author@example.invalid'},B={id:'qa-chair',email:'chair@example.invalid'},C={id:'qa-stranger',email:'stranger@example.invalid'};
function headers(u){return u?{'Connection':'close','oai-authenticated-user-id':u.id,'oai-authenticated-user-email':u.email}:{};}
async function get(u,id){const r=await fetch(base+'/api/council'+(id?'?id='+id:''),{headers:headers(u)});return {status:r.status,data:await r.json()};}
async function post(u,body,origin=base){const r=await fetch(base+'/api/council',{method:'POST',headers:{...headers(u),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});const text=await r.text();let data;try{data=JSON.parse(text)}catch{data={error:text}};return {status:r.status,data};}
function ok(r){assert.equal(r.status,200,JSON.stringify(r));return r.data;}
assert.equal((await get()).status,401);
const approvalPage=await fetch(base+'/approval');assert.equal(approvalPage.status,200,'The built approval page must render without duplicate React hook runtimes.');assert.ok((await approvalPage.text()).includes('議會工作室'));
const initial=ok(await get(A));
if(initial.setup)ok(await post(A,{action:'setup',name:'測試承辦',confirm:true}));
else assert.equal(initial.user.id,A.id,'Use an isolated local QA workspace.');
let a=ok(await get(A));
ok(await post(A,{action:'member',id:A.id,roles:['admin','member','procedure','secretary'],active:true,revision:a.workspaceRevision}));
a=ok(await get(A));const stale=a.workspaceRevision;
ok(await post(A,{action:'consent',consent:true,revision:a.workspaceRevision}));
assert.equal((await post(A,{action:'consent',consent:false,revision:stale})).status,409);
a=ok(await get(A));if(!a.workspace.members.some(m=>m.id===B.id)){ok(await post(A,{action:'invite',name:'測試議長',email:B.email,roles:['speaker'],revision:a.workspaceRevision}));ok(await post(B,{action:'join'}));}let b=ok(await get(B));ok(await post(B,{action:'consent',consent:true,revision:b.workspaceRevision}));
const p={type:'proposal',title:'整合測試提案（非真實議案）',meeting:'本機測試會議',meetingTime:'2026-10-29T18:30',location:'測試辦公室',body:'測試用文件，不具議事效力。',route:[{id:A.id},{id:B.id}],recipients:[B.id],participants:[]};
const created=ok(await post(A,{action:'create',payload:p}));let d=ok(await get(A,created.id)).doc;

ok(await post(A,{action:'submit',id:d.id,revision:d.revision,payload:{}}));d=ok(await get(A,d.id)).doc;assert.match(d.number,/試辦議字第/);
assert.equal((await post(B,{action:'approve',id:d.id,revision:d.revision,payload:{signature:'測試議長',confirm:true}})).status,403);
const old=d.revision;ok(await post(A,{action:'approve',id:d.id,revision:d.revision,payload:{signature:'測試承辦',confirm:true}}));
assert.equal((await post(B,{action:'approve',id:d.id,revision:old,payload:{signature:'測試議長',confirm:true}})).status,409);
d=ok(await get(B,d.id)).doc;ok(await post(B,{action:'approve',id:d.id,revision:d.revision,payload:{signature:'測試議長',confirm:true}}));d=ok(await get(A,d.id)).doc;assert.equal(d.status,'approved');assert.equal(await verifyDocument(d),true);
ok(await post(B,{action:'receipt',id:d.id,revision:d.revision,payload:{}}));d=ok(await get(A,d.id)).doc;assert.equal(d.receipts.length,1);
assert.equal((await post(A,{action:'archive',id:d.id,revision:d.revision,payload:{}})).status,400);
ok(await post(A,{action:'paper',id:d.id,revision:d.revision,payload:{reference:'本機測試紙本資料夾 QA-1'}}));d=ok(await get(A,d.id)).doc;
ok(await post(A,{action:'archive',id:d.id,revision:d.revision,payload:{}}));d=ok(await get(A,d.id)).doc;assert.equal(d.status,'archived');assert.equal(await verifyDocument(d),true);
assert.equal(ok(await get(C)).pending,true);assert.equal((await get(C,d.id)).status,403);
const second=ok(await post(A,{action:'create',payload:{...p,title:'附件整合測試（非真實議案）'}}));let fdoc=ok(await get(A,second.id)).doc;
const form=new FormData();form.append('id',fdoc.id);form.append('revision',String(fdoc.revision));form.append('file',new File(['safe QA content'],'qa.txt',{type:'text/plain'}));
const upload=await fetch(base+'/api/council',{method:'POST',headers:{...headers(A),Origin:base},body:form});assert.equal(upload.status,200,await upload.text());fdoc=ok(await get(A,fdoc.id)).doc;assert.equal(fdoc.version,2);assert.equal(await verifyDocument(fdoc),true);
const key=fdoc.payload.attachments[0].key,download=await fetch(base+'/api/attachment?id='+fdoc.id+'&key='+encodeURIComponent(key),{headers:headers(A)});assert.equal(download.status,200);assert.equal(await download.text(),'safe QA content');
assert.equal((await fetch(base+'/api/attachment?id='+fdoc.id+'&key='+encodeURIComponent(key),{headers:headers(C)})).status,403);
assert.equal((await post(A,{action:'submit',id:d.id,revision:d.revision,payload:{}},'https://other.invalid')).status,403);
assert.equal((await get(A,d.id)).status,200);
console.log('PASS: identity, role checks, state persistence, revision conflicts, origin checks, sequential approval, receipt, archive, R2 upload/download and attachment authorization.');
const transferId='25bfb4c2-7045-4f7c-b36b-c86ae97714b1';
const originalImport={action:'create',transferId,payload:{...p,title:'會議六寶帶入測試（合成資料）'}};
const concurrent=await Promise.all([post(A,originalImport),post(A,originalImport)]),imported=concurrent.map(ok);
assert.equal(imported[0].id,imported[1].id,'A transfer creates one stable draft under concurrent retries.');
const repeated=ok(await post(A,{...originalImport,payload:{...originalImport.payload,title:'重試不得覆寫既有草稿'}}));assert.equal(repeated.id,imported[0].id);assert.equal(repeated.duplicate,true);
let importedDoc=ok(await get(A,repeated.id)).doc;assert.equal(importedDoc.status,'draft');assert.equal(importedDoc.payload.title,originalImport.payload.title);assert.equal(importedDoc.origin.transferId,transferId);assert.equal(importedDoc.approvals.length,0);
const originalName='原始簡報_'+ '學生議會資料'.repeat(35)+'.pptx',originalBytes='original presentation bytes';
const material=new FormData();material.append('id',importedDoc.id);material.append('revision',String(importedDoc.revision));material.append('file',new File([originalBytes],originalName,{type:'application/vnd.openxmlformats-officedocument.presentationml.presentation'}));
const materialResponse=await fetch(base+'/api/council',{method:'POST',headers:{...headers(A),Origin:base},body:material});assert.equal(materialResponse.status,200,await materialResponse.text());
importedDoc=ok(await get(A,importedDoc.id)).doc;assert.equal(importedDoc.payload.attachments[0].name,originalName);assert.equal(await verifyDocument(importedDoc),true);
const actualFile=await fetch(base+'/api/attachment?id='+importedDoc.id+'&key='+encodeURIComponent(importedDoc.payload.attachments[0].key),{headers:headers(A)});assert.equal(actualFile.status,200);assert.equal(await actualFile.text(),originalBytes);
assert.ok(actualFile.headers.get('Content-Disposition').includes(encodeURIComponent(originalName)));
console.log('PASS: meeting import concurrency/idempotency, no automatic approval, complete Unicode filenames and original PPTX attachment bytes.');
