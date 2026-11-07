const test=require('node:test');
const assert=require('node:assert/strict');
const form=require('../meeting-form.js');
const docs=require('../documents.js');
const fs=require('node:fs');
const {environment,TYPES}=require('./native-docx-fixtures.cjs');
const JSZip=require('../vendor/jszip.min.js');
const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main';

test('meeting year and complete issue number derive from date/reference and preserve explicit overrides',()=>{
 assert.equal(form.headerTitle({headerTitle:'學生議會',date:'2026/11/07'}),'115年 學生議會');
 assert.equal(form.headerTitle({headerTitle:'114年 學生議會',headerYear:'115'}),'115年 學生議會');
 assert.equal(form.headerTitle({headerTitle:'114年學權委員會',date:'115/11/07'}),'114年學權委員會');
 assert.equal(form.headerTitle({meetingName:'115年第一次常會'}),'115年 學生議會');
 assert.equal(form.issueNumber({reference:'SC-220021'}),'北科大學字第 SC-220021 號');
 assert.equal(form.issueNumber({reference:'SC-220021',issueNumber:'核准的自訂字號'}),'核准的自訂字號');
});

test('autofill follows roster changes, distinguishes copies/observers and keeps manual overrides',()=>{
 const state={date:'115/11/07',time:'14:30',reference:'SC-220021',proposalAuthor:'提案甲',personnelDirectory:[{name:'提案甲',unit:'法制委員會'}]};
 const people=[{name:'出席甲',category:'present',copy:true},{name:'列席乙',category:'observer'},{name:'副本丙',category:'copy'}];
 let last=form.autofill(state,{},people);
 assert.equal(state.recipient,'同出席者');assert.equal(state.priority,'普通件');assert.equal(state.meetingKind,'常會');assert.equal(state.proposalDate,'115/11/07');assert.equal(state.proposalTime,'14:30');assert.equal(state.actualAttendees,'出席甲');assert.equal(state.actualObservers,'列席乙');
 assert.equal(state.expectedCount,'1');assert.equal(state.attendanceCount,'1');assert.equal(state.absentCount,'0');assert.equal(state.proposalUnit,'法制委員會');
 state.reference='SC-220022';people.push({name:'出席丁',category:'present'});last=form.autofill(state,last,people);
 assert.equal(state.issueNumber,'北科大學字第 SC-220022 號');assert.equal(state.actualAttendees,'出席甲、出席丁');assert.equal(state.expectedCount,'2');
 Object.assign(state,{issueNumber:'另案字號',recipient:'各系代表',actualAttendees:'出席甲',attendanceCount:'1'});
 form.autofill(state,last,[...people,{name:'出席戊',category:'present'}]);
 assert.equal(state.issueNumber,'另案字號');assert.equal(state.recipient,'各系代表');assert.equal(state.actualAttendees,'出席甲');assert.equal(state.attendanceCount,'1');assert.equal(state.expectedCount,'3');assert.equal(state.absentCount,'2');
});

test('legacy copy categories migrate without losing contact details or joining attendance',()=>{
 const s={participants:[{name:'甲',category:'present_copy',email:'a@example.invalid'},{name:'乙',category:'copy',email:'b@example.invalid'},{name:'丙',category:'observer'}],personnelSelection:[{directoryId:'a',category:'present_copy'},{directoryId:'b',category:'copy'}]};
 form.upgrade(s);assert.deepEqual(s.participants.map(p=>p.category),['present','observer']);assert.equal(s.copyRecipients,'甲、乙');assert.equal(s.copyPeople[0].email,'b@example.invalid');assert.equal(s.personnelSelection.length,1);
 const once=JSON.stringify(s);form.upgrade(s);assert.equal(JSON.stringify(s),once);
});

test('legacy registered raw issue numbers gain the full prefix, while custom numbers remain intact',()=>{
 const legacy={reference:'SC-220021',issueNumber:'SC-220021',meetingCompleted:true,minutesReviewed:true};
 form.upgrade(legacy);assert.equal(legacy.issueNumber,'北科大學字第 SC-220021 號');assert.equal(legacy.meetingCompleted,false);assert.equal(legacy.minutesReviewed,false);
 const custom={reference:'SC-220021',issueNumber:'另案字號'};form.upgrade(custom);assert.equal(custom.issueNumber,'另案字號');
});

test('personnel picker keeps names and units without appending repeated job titles',()=>{
 const personnel=require('../personnel.js'),directory=personnel.normalizeDirectory([{id:'short-name',name:'測試甲',unit:'學生議會',role:'議長',positions:[{unit:'學生議會',role:'議長'},{unit:'法制委員會',role:'委員'}]}]);
 const html=personnel.renderList(directory,[]);assert.match(html,/>測試甲<\/strong>/);assert.match(html,/學生議會、法制委員會/);assert.doesNotMatch(html,/議長|委員；/);
 assert.ok(personnel.filterDirectory(directory,{query:'議長'}).length,'Job titles remain searchable in the original directory');
});

test('individual rows serialize to formal Chinese numbering, with children resetting at each parent',()=>{
 const output=form.serialize([{level:0,text:'主席致詞'},{level:1,text:'報告'},{level:2,text:'工作進度'},{level:3,text:'確認附件\n補充來源'},{level:0,text:'討論'},{level:1,text:'第二案'}]);
 assert.equal(output,'壹、主席致詞\n一、報告\n(一)工作進度\n1.確認附件\n  補充來源\n貳、討論\n一、第二案');
 assert.deepEqual(form.items(output).map(p=>p.level),[0,1,2,3,0,1]);
 assert.equal(form.serialize([{level:1,text:'第一點'},{level:1,text:'第二點'}],1),'一、第一點\n二、第二點');
});

test('all six native forms have heavy black outer edges and preserve year',async()=>{
 const {api,context}=environment();
 for(const kind of TYPES){
  const zip=await JSZip.loadAsync(await (await api.generate(kind,{date:'115/11/07',headerTitle:'學生議會',reference:'SC-220021'})).arrayBuffer());
  const xml=await zip.file('word/document.xml').async('string'),doc=new context.DOMParser().parseFromString(xml,'application/xml');
  const table=Array.from(doc.getElementsByTagNameNS(W,'body')[0].childNodes).find(n=>n.localName==='tbl');
  const pr=Array.from(table.childNodes).find(n=>n.localName==='tblPr'),borders=pr.getElementsByTagNameNS(W,'tblBorders')[0];
  for(const edge of ['top','left','bottom','right']){const b=borders.getElementsByTagNameNS(W,edge)[0];assert.equal(b.getAttributeNS(W,'val'),'single',kind);assert.equal(b.getAttributeNS(W,'sz'),'18',kind);assert.equal(b.getAttributeNS(W,'color'),'000000',kind);}
  const parts=await Promise.all(Object.values(zip.files).filter(f=>/^word\/(?:document|header\d+)\.xml$/.test(f.name)).map(f=>f.async('string')));
  assert.match(parts.join(''),/115年 學生議會/);
 }
});

test('HTML preview matches default notice, copies, minutes roster and cancelled cosigner image behavior',()=>{
 const data={date:'115/11/07',headerTitle:'學生議會',reference:'SC-220021',participants:[{name:'出席甲',category:'present',copy:true},{name:'列席乙',category:'observer'},{name:'僅副本丙',category:'copy'}],coSigners:'連署甲、連署乙、連署丙',stamps:[{role:'cosigner1',dataUrl:'data:image/png;base64,cancelled'}]};
 const notice=docs.render('notice',data);assert.match(notice,/同出席者/);assert.match(notice,/北科大學字第 SC-220021 號/);assert.match(notice,/115年 學生議會/);
 const minutes=docs.render('minutes',data);assert.match(minutes,/出席甲/);assert.match(minutes,/列席乙/);assert.doesNotMatch(minutes,/僅副本丙/);
 assert.doesNotMatch(docs.render('proposal',data),/base64,cancelled/);assert.match(docs.render('proposal',data),/連署甲、連署乙、連署丙/);
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');assert.match(html,/id="headerYear"/);assert.match(html,/id="copyRecipientsChoice"/);
});

test('explicit zero actual attendance never falls back to the invited roster',async()=>{
 const data={participants:[{name:'僅受邀人員',role:'多重職務',category:'present'}],actualAttendees:'',attendanceCount:'0',expectedCount:'1',absentCount:'1'};
 assert.doesNotMatch(docs.render('minutes',data),/僅受邀人員/);
 const {api}=environment(),zip=await JSZip.loadAsync(await(await api.generate('minutes',data)).arrayBuffer());
 assert.doesNotMatch(await zip.file('word/document.xml').async('string'),/僅受邀人員/);
 const notice=await JSZip.loadAsync(await(await api.generate('notice',data)).arrayBuffer());
 assert.doesNotMatch(await notice.file('word/document.xml').async('string'),/多重職務/);
});
