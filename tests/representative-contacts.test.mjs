import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {cleanContact,contactProjection} from '../lib/representative-contacts.mjs';
test('contact data accepts explicit public methods without copying authentication or school fields',()=>{const result=cleanContact({role:' 學生代表 ',contactEmail:'public@example.invalid',phone:'02-1234-5678 分機 123',otherContact:'LINE：example\n可聯絡時間：週一下午',email:'PRIVATE_LOGIN',studentId:'PRIVATE_SCHOOL_ID',owner:'PRIVATE_OWNER'});assert.equal(result.role,'學生代表');assert.ok(!JSON.stringify(result).includes('PRIVATE_'));assert.equal(result.otherContact.split('\n').length,2);});
test('contact validation refuses malformed mail, control characters and oversized values',()=>{for(const value of [{contactEmail:'bad@@example.org'},{contactEmail:'a@example.org\r\nBcc:b@example.org'},{phone:'123\n456'},{otherContact:'bad\u0000value'},{lineId:'bad\naccount'},{instagram:'https://example.org'},{role:123},{phone:'1'.repeat(81)}])assert.throws(()=>cleanContact(value));assert.deepEqual(cleanContact({}),{role:'',contactEmail:'',phone:'',lineId:'',instagram:'',otherContact:''});});
test('public projection has no account identifiers, revision or private record metadata',()=>{const member={name:'測試代表',email:'PRIVATE_LOGIN@example.invalid',source:'PRIVATE_SOURCE'},record={email:member.email,revision:7,updated:'2026-10-30T00:00:00Z',data:JSON.stringify({contactEmail:'public@example.invalid',phone:'0900-000-000',otherContact:'LINE：sample',studentId:'PRIVATE_ID'})};const publicRow=contactProjection(member,record);assert.ok(!JSON.stringify(publicRow).includes('PRIVATE_'));assert.deepEqual(Object.keys(publicRow).sort(),['lineId','instagram','contactEmail','name','otherContact','phone','role','updated'].sort());assert.equal(contactProjection(member,null).contactEmail,'');assert.equal(contactProjection(member,null).phone,'');});
test('imported social handles fill older profiles and explicit edits and removals win',()=>{
 const member={name:'甲',published:{lineId:'sample-line',instagram:'@sample.ig'}};
 assert.equal(contactProjection(member,{data:'{}'}).instagram,'sample.ig');
 const updated=contactProjection(member,{data:JSON.stringify({lineId:'',instagram:'new.ig'})});
 assert.equal(updated.lineId,'');
 assert.equal(updated.instagram,'new.ig');
});
test('contact migration preserves existing report data and begins with no contact records',()=>{const db=new DatabaseSync(':memory:');try{db.exec("CREATE TABLE reports (id TEXT PRIMARY KEY,data TEXT); INSERT INTO reports VALUES ('kept','private');");db.exec(readFileSync(new URL('../drizzle/0006_representative_contacts.sql',import.meta.url),'utf8'));assert.equal(db.prepare('SELECT data FROM reports').get().data,'private');assert.equal(db.prepare('SELECT COUNT(*) AS n FROM representative_contacts').get().n,0);}finally{db.close();}});
