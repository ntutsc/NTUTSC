import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionMembers,publishedDirectory} from '../lib/session-directory.mjs';
test('socials are joined only for an existing published representative with both matching identifiers',()=>{
 const roster=JSON.stringify([{name:'甲',contactEmail:'a@example.invalid',departments:[],clubs:[]}]);
 const lookup=name=>publishedDirectory(roster,JSON.stringify([{name,email:'A@example.invalid',instagram:'rep.ig',lineId:'line-id'}]));
 assert.equal(lookup('甲')[0].instagram,'rep.ig');
 assert.equal(lookup('乙')[0].instagram,undefined);
 assert.deepEqual(publishedDirectory('[]',JSON.stringify([{name:'甲',email:'a@example.invalid'}])),[]);
});
test('published contacts combine with the editable roster without granting roles or reviving revoked names',()=>{
 const contact={name:'甲',contactEmail:'a@example.invalid',departments:['系會'],clubs:['社團']};
 const list=publishedDirectory(JSON.stringify([contact]));
 assert.equal(sessionMembers([],list)[0].published.name,'甲');
 assert.equal(sessionMembers([{name:'甲',email:'other@example.invalid',state:'disabled'}],list).length,0);
 const rows=sessionMembers([{name:'甲',email:'login@example.invalid',state:'active'}],list);
 assert.equal(rows.length,1);assert.equal(rows[0].email,'login@example.invalid');assert.equal(rows[0].published.contactEmail,'a@example.invalid');
});
