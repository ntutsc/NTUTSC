const test=require('node:test'),assert=require('node:assert/strict'),bridge=require('../council-bridge.js');
const meeting=()=>({meetingName:'115年十月份學權常會',reference:'SC-210017',date:'115/10/29',time:'下午 6:30',calendar:'roc',location:'學生活動中心三樓學生議會辦公室',chair:'主席',recorder:'紀錄人',reason:'學生權益討論',outline:'壹、主席致詞\n貳、討論事項',minutesBody:'壹、報告事項\n決議：請於下次會議提出修正。',attendees:'委員甲、委員乙',observers:'列席甲',resolutions:[{text:'請於下次會議提出修正。',previousMeetingReference:'SC-210014'}],attachments:[]});

test('meeting transfer maps all six types, ROC time, original reference and editable content',()=>{
  for(const [kind,spec]of Object.entries(bridge.KINDS)){const result=bridge.toDraft(meeting(),kind);assert.equal(result.type,spec.type);assert.equal(result.meetingTime,'2026-10-29T18:30');assert.equal(result.meetingNo,'SC-210017');assert.equal(result.location,meeting().location);assert.deepEqual(result.route,[]);assert.deepEqual(result.recipients,[]);}
  assert.match(bridge.toDraft(meeting(),'minutes').body,/壹、報告事項\n決議：請於下次會議提出修正/);
  assert.match(bridge.toDraft(meeting(),'resolutions').body,/上次會議字號：SC-210014/);
  assert.equal(bridge.toDraft({...meeting(),date:'',time:'',location:''},'notice').meetingTime,'');
  assert.throws(()=>bridge.toDraft({...meeting(),minutesBody:'字'.repeat(50001)},'minutes'),/原稿不會被截短/);
});

test('staging preserves original attachment names and bytes and only writes a browser transfer',async()=>{
  let stored,generated=0;const name='115年會議資料 原始檔名（甲）.pdf',blob=new Blob(['original bytes']),data={...meeting(),attachments:[{name,blob,selectedForMail:true},{name:'不寄出.txt',blob:new Blob(['excluded']),selectedForMail:false}]};
  const packet=await bridge.stage(data,'minutes',{generate:async(kind,received)=>{assert.equal(kind,'minutes');assert.equal(received.meetingName,data.meetingName);generated++;return new Blob(['PK-test'],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});},convert:async(word,name)=>{assert.match(name,/\.docx$/);assert.equal(await word.text(),'PK-test');return new Blob(['%PDF-test'],{type:'application/pdf'});},put:async value=>{stored=value;}});
  assert.equal(generated,1);assert.equal(packet.files.length,2);assert.equal(packet.files[1].name,name);assert.equal(packet.files[1].blob,blob);assert.equal(await packet.files[1].blob.text(),'original bytes');assert.equal(packet.docId,null);assert.equal(stored.id,packet.id);assert.equal(bridge.validate(packet),packet);assert.ok(bridge.validId(packet.id));
  assert.equal(packet.draft.type,'file');assert.match(packet.files[0].name,/\.pdf$/);assert.equal(await packet.files[0].blob.text(),'%PDF-test');
});

test('missing or unsupported originals stop staging without silently omitting files',async()=>{
  let stored=0;const options={generate:async()=>new Blob(['Word']),convert:async()=>new Blob(['%PDF']),put:async()=>{stored++;}};
  await assert.rejects(bridge.stage({...meeting(),attachments:[{name:'原檔.pdf',selectedForMail:true}]},'notice',options),/原檔遺失/);
  await assert.rejects(bridge.stage({...meeting(),attachments:Array(12).fill({name:'資料.pdf',blob:new Blob(['pdf'])})},'notice',options),/12 個檔案/);
  assert.equal(stored,0);
});
