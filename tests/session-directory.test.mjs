import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionMembers,publishedDirectory} from '../lib/session-directory.mjs';
test('published contacts combine with the editable roster without granting roles or reviving revoked names',()=>{
 const contact={name:'甲',contactEmail:'a@example.invalid',departments:['系會'],clubs:['社團']};
 const list=publishedDirectory(JSON.stringify([contact]));
 assert.equal(sessionMembers([],list)[0].published.name,'甲');
 assert.equal(sessionMembers([{name:'甲',email:'other@example.invalid',state:'disabled'}],list).length,0);
 const rows=sessionMembers([{name:'甲',email:'login@example.invalid',state:'active'}],list);
 assert.equal(rows.length,1);assert.equal(rows[0].email,'login@example.invalid');assert.equal(rows[0].published.contactEmail,'a@example.invalid');
});
