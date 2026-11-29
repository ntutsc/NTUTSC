import assert from 'node:assert/strict';
import test from 'node:test';
import {cleanMeeting,publicMeeting,fromStudio} from '../lib/council-meetings.mjs';
test('bill search sees only explicitly approved fields in the published meeting snapshot',()=>{
 const base={title:'例會',date:'2026-11-30',term:'22',committee:'議會',summary:'公開摘要'};
 const draft=cleanMeeting({...base,bills:[{title:'公開案',stage:'通過',decision:'修正通過',publish:true,notes:'private'},{title:'私人草稿',publish:false}]});
 const snapshot=publicMeeting(draft,'id',[],'確認人','2026-11-30');
 assert.deepEqual(snapshot.bills,[{title:'公開案',number:'',stage:'通過',decision:'修正通過'}]);
 draft.bills[0].decision='內部修改';assert.equal(snapshot.bills[0].decision,'修正通過');
 assert.deepEqual(publicMeeting(cleanMeeting(base),'id',[],'人','時間').bills,[]);
 assert.throws(()=>cleanMeeting({...base,bills:[{title:'  '}]}));
 assert.equal(fromStudio({meetingName:'會議',subject:'六寶案由'}).bills[0].publish,false);
});
