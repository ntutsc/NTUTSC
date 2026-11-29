import assert from 'node:assert/strict';
import test from 'node:test';
import {createDriveArchive} from '../server/drive-archive.mjs';
import {REQUIRED_GOOGLE_ACCOUNT} from '../server/google-auth.mjs';

test('resumable school Drive archive verifies bytes and records each business row and attachment in its manifest',async()=>{
 let version=0,journal='',seq=0;
 const files=new Map([['parent',{mimeType:'application/vnd.google-apps.folder',owners:[{emailAddress:REQUIRED_GOOGLE_ACCOUNT}],shared:false}]]);
 const bucket={
   async get(key){if(key==='files/m.txt')return {body:'abc',size:3,httpMetadata:{contentType:'text/plain'}};return journal?{etag:String(version),json:async()=>JSON.parse(journal)}:null;},
   async put(key,value,{onlyIf}){if(onlyIf.etagMatches&&onlyIf.etagMatches!==String(version))return null;journal=value;return {etag:String(++version)};},
   async list(opts){return {objects:opts.startAfter?[]:[{key:'files/m.txt'}]};}
 };
 const db={prepare(sql){return {bind(row){return {first:async()=>sql.includes(' FROM reports ')&&row===0?{archive_cursor:2,id:'abc',data:'a report'}:null};}};}};
 async function transport(raw,init){
   const u=new URL(raw),id=u.pathname.split('/').at(-1);
   if(id==='generateIds')return Response.json({ids:Array.from({length:Number(u.searchParams.get('count'))},()=>String(++seq))});
   if(init.method==='POST'){const m=JSON.parse(init.body);files.set(m.id,{...m,owners:[{emailAddress:REQUIRED_GOOGLE_ACCOUNT}],size:'0',shared:false});return Response.json({id:m.id});}
   if(init.method==='PATCH')return new Response(null,{headers:{Location:'https://www.googleapis.com/session/'+id}});
   if(init.method==='PUT'){const m=files.get(id);m.body=init.body;m.size=String(new TextEncoder().encode(init.body).length);return Response.json({id});}
   return Response.json(files.get(id));
 }
 const handler=createDriveArchive({authorize:async()=>({account:REQUIRED_GOOGLE_ACCOUNT,accessToken:'test'}),access:async()=>({admin:true}),transport});
 const env={DB:db,BUCKET:bucket,COUNCIL_ARCHIVE_FOLDER_ID:'parent',GOOGLE_CLIENT_SECRET:'excluded-secret'};
 async function run(action){const r=await handler(new Request('https://test.example/api/google/workspace-archive?action='+action,{method:'POST',headers:{Origin:'https://test.example'}}),env);const body=await r.json();assert.equal(r.status,200,body.message);return body;}
 let s=await run('start');for(let i=0;i<30&&s.status==='running';i++)s=await run('continue');
 assert.equal(s.status,'completed');assert.equal(s.items,3);
 const data=[...files.values()];assert.equal(JSON.parse(data.find(f=>f.name==='reports-2.json').body).row.id,'abc');
 assert.match(data.find(f=>f.name==='歸檔清冊.csv').body,/files\/m\.txt/);
 assert.ok(!JSON.stringify(data).includes('excluded-secret'));
 assert.equal((await run('continue')).items,3);
});
