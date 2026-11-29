import test from 'node:test';
import assert from 'node:assert/strict';
import {archiveSpreadsheetId,indexArchive} from '../server/archive-index.mjs';
test('archive index allows a Google Sheets URL and appends one row per verified folder',async()=>{
 assert.equal(archiveSpreadsheetId('https://docs.google.com/spreadsheets/d/valid_123/edit'),'valid_123');
 assert.equal(archiveSpreadsheetId('https://example.invalid/spreadsheets/d/abc'),'');
 const rows=[];
 const call=async(url,init)=>{if(init)rows.push(...JSON.parse(init.body).values);return Response.json({values:rows});};
 const batch={folder:'folder1',at:'2026-11-30T00:00:00Z',entries:[{},{}]};
 await indexArchive(call,'s',batch,'https://drive.google.com/open?id=csv');
 await indexArchive(call,'s',batch,'https://drive.google.com/open?id=csv');
 assert.equal(rows.length,1);assert.equal(rows[0][2],2);
});
