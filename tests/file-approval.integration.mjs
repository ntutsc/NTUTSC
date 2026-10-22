// Synthetic accounts and documents only, against the built loopback Worker.
import assert from 'node:assert/strict';
import {PDFDocument,StandardFonts,PDFName} from '../lib/council/pdf-lib.mjs';
import {verifyDocument} from '../lib/council/workflow.mjs';
const base=process.env.COUNCIL_TEST_URL||'http://127.0.0.1:5199';assert.equal(new URL(base).hostname,'127.0.0.1');
const A={id:'qa-author',email:'author@example.invalid'},B={id:'qa-chair',email:'chair@example.invalid'},C={id:'qa-stranger',email:'stranger@example.invalid'};
const headers=u=>({'oai-authenticated-user-id':u.id,'oai-authenticated-user-email':u.email,'Connection':'close'});
async function request(u,body){const r=await fetch(base+'/api/council',{method:'POST',headers:{...headers(u),Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};}
const ok=r=>{assert.equal(r.status,200,JSON.stringify(r));return r.data;};
async function read(id,u=A){const r=await fetch(base+'/api/council?id='+id,{headers:headers(u)});assert.equal(r.status,200);return (await r.json()).doc;}
const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.TimesRoman);pdf.addPage([595,842]).drawText('Original file 2026-10-22',{font,x:50,y:700,size:18});const bytes=await pdf.save(),name='原始檔名_日期留白測試.pdf';
const form={type:'file',title:'PDF 電子章本機測試（非正式文件）',body:'',documentDate:'',route:[{id:B.id}],recipients:[],participants:[]};
const created=ok(await request(A,{action:'create',payload:form}));let d=await read(created.id);assert.equal(d.payload.documentDate,'');assert.equal((await request(A,{action:'submit',id:d.id,revision:d.revision})).status,400);
const upload=new FormData();upload.append('id',d.id);upload.append('revision',d.revision);upload.append('file',new Blob([bytes],{type:'application/pdf'}),name);const saved=await fetch(base+'/api/council',{method:'POST',headers:{...headers(A),Origin:base},body:upload});assert.equal(saved.status,200,await saved.text());d=await read(d.id);assert.equal(d.payload.attachments[0].name,name);
ok(await request(A,{action:'submit',id:d.id,revision:d.revision}));d=await read(d.id);const key=d.payload.attachments[0].key,png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7X0AAAAASUVORK5CYII=',seal={png,attachmentKey:key,page:1,x:.6,y:.7,width:.2,height:.09,printedDate:''};
assert.equal((await request(A,{action:'approve',id:d.id,revision:d.revision,payload:{signature:'測試承辦',confirm:true,seal}})).status,403);
assert.equal((await request(B,{action:'approve',id:d.id,revision:d.revision,payload:{signature:'測試議長',confirm:true,seal:{...seal,page:999}}})).status,400);assert.equal((await read(d.id)).approvals.length,0);
ok(await request(B,{action:'approve',id:d.id,revision:d.revision,payload:{signature:'測試議長',confirm:true,seal}}));d=await read(d.id);assert.equal(d.status,'approved');assert.equal(d.approvals[0].seal.printedDate,'');assert.equal(await verifyDocument(d),true);
const url=base+'/api/attachment?id='+d.id+'&key='+encodeURIComponent(key),original=await fetch(url,{headers:headers(A)});assert.equal(original.headers.get('Content-Type'),'application/pdf');assert.ok(Buffer.from(await original.arrayBuffer()).equals(Buffer.from(bytes)));
const signed=await fetch(url+'&signed=1',{headers:headers(A)});assert.equal(signed.status,200,await signed.clone().text());assert.ok(signed.headers.get('Content-Disposition').includes(encodeURIComponent(name.replace('.pdf','_已核章.pdf'))));const output=await PDFDocument.load(await signed.arrayBuffer());assert.equal(output.getPageCount(),1);assert.equal(output.getPage(0).getSize().width,595);assert.ok(output.getPage(0).node.Resources().lookup(PDFName.of('XObject')).entries().length);
assert.equal((await fetch(url+'&signed=1',{headers:headers(C)})).status,403);assert.equal((await request(B,{action:'approve',id:d.id,revision:d.revision,payload:{signature:'測試議長',confirm:true,seal}})).status,409);
console.log('PASS: PDF upload, optional blank date, one-person route, invalid-page rejection before signing, authenticated seal persistence, original bytes and fonts preserved, signed PDF download, and unauthorized access rejection.');
