(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./document-paragraphs.js'):root.MeetingParagraphs);if(typeof module==='object'&&module.exports)module.exports=api;else root.MeetingForm=api;})(typeof globalThis!=='undefined'?globalThis:this,function(Paragraphs){
 'use strict';
 const text=v=>String(v==null?'':v).trim();
 const names=v=>[...new Set((Array.isArray(v)?v:String(v||'').split(/[\r\n,，、;；]+/)).map(v=>text(v?.name||v)).filter(Boolean))];
 const isCopy=p=>p?.copy===true||['copy','present_copy','副本','出席及副本'].includes(p?.category);
 const isObserver=p=>['observer','列席','受邀列席'].includes(p?.category);
 const isCopyOnly=p=>['copy','副本'].includes(p?.category);
 function year(data){const explicit=text(data.headerYear);if(/^\d{2,3}$/.test(explicit))return explicit;const m=text(data.date).normalize('NFKC').match(/^(?:中華民國|民國|西元|公元)?\s*(\d{2,4})[年/.\-]/);if(m)return String(+m[1]>1911?+m[1]-1911:+m[1]);const title=text(data.meetingName).match(/^(\d{2,3})\s*年/);return title?title[1]:'';}
 function headerTitle(data){let title=text(data.headerTitle);if(!title&&!year(data))return '';if(!text(data.headerYear)&&/^\d{2,3}\s*年?/.test(title))return title;if(text(data.headerYear))title=title.replace(/^\d{2,3}\s*年?\s*/,'');return [year(data)?year(data)+'年':'',title||'學生議會'].filter(Boolean).join(' ');}
 function issueNumber(data){return text(data.issueNumber)||automaticIssueNumber(data.reference||data.documentNo||data.meetingCode||data.referenceNo);}
 function automaticIssueNumber(reference){return text(reference)?'北科大學字第 '+text(reference)+' 號':'北科大學字';}
 function upgrade(state){
  if(text(state.reference)&&text(state.issueNumber)===text(state.reference)){state.issueNumber=automaticIssueNumber(state.reference);state.meetingCompleted=false;state.minutesReviewed=false;}
  const copies=names(state.copyRecipients),people=Array.isArray(state.participants)?state.participants:[],oldCopies=Array.isArray(state.copyPeople)?state.copyPeople:[];
  state.copyPeople=[...oldCopies,...people.filter(isCopyOnly)].filter((p,i,a)=>p&&text(p.name)&&a.findIndex(q=>q?.name===p.name&&q?.directoryId===p.directoryId)===i).map(p=>({...p,category:'copy'}));
  for(const p of people)if(isCopy(p)&&!copies.includes(p.name))copies.push(p.name);
  state.copyRecipients=copies.join('、');state.participants=people.filter(p=>!isCopyOnly(p)).map(p=>({...p,category:isObserver(p)?'observer':'present'}));
  state.personnelSelection=(state.personnelSelection||[]).filter(p=>!isCopyOnly(p)).map(p=>({...p,category:isObserver(p)?'observer':'present'}));
  return state;
 }
 function autofill(state,last={},people=[]){
  const present=names(people.filter(p=>!isObserver(p)&&!isCopyOnly(p))),observers=names(people.filter(isObserver));
  const p=(state.personnelDirectory||[]).filter(p=>p.name===state.proposalAuthor);
  const values={recipient:'同出席者',priority:'普通件',meetingKind:'常會',proposalDate:state.date||'',proposalTime:state.time||'',issueNumber:automaticIssueNumber(state.reference),actualAttendees:present.join('、'),actualObservers:observers.join('、'),expectedCount:present.length?String(present.length):'',proposalUnit:p.length===1?p[0].unit||'':''};
  for(const [key,value]of Object.entries(values))if(!text(state[key])||state[key]===last[key])state[key]=value;
  values.attendanceCount=names(state.actualAttendees).length?String(names(state.actualAttendees).length):'';
  if(!text(state.attendanceCount)||state.attendanceCount===last.attendanceCount)state.attendanceCount=values.attendanceCount;
  values.absentCount=state.expectedCount!==''&&state.attendanceCount!==''?String(Math.max(0,Number(state.expectedCount)-Number(state.attendanceCount))):'';
  if(!text(state.absentCount)||state.absentCount===last.absentCount)state.absentCount=values.absentCount;
  return values;
 }
 function prefix(level,n){return level===0?Paragraphs.chineseNumber(n,true)+'、':level===1?Paragraphs.chineseNumber(n,false)+'、':level===2?'('+Paragraphs.chineseNumber(n,false)+')':n+'.';}
 function items(value,base=0){return Paragraphs.parse(value,{baseLevel:base}).map(p=>({level:p.level,text:p.text}));}
 function serialize(rows,base=0){const counters=[0,0,0,0];return rows.filter(r=>text(r.text)).map((r,i)=>{const level=Math.max(base,Math.min(3,Number(r.level)||base));r.level=i===0?base:level;for(let j=r.level+1;j<4;j++)counters[j]=0;const lines=String(r.text).replace(/\r\n?/g,'\n').split('\n');return prefix(r.level,++counters[r.level])+lines[0]+lines.slice(1).map(s=>'\n  '+s).join('');}).join('\n');}
 function mount(options){
  const doc=options.document||document,$=id=>doc.getElementById(id),get=options.getState,change=options.onChange;
  if(!$('outlineItems')||!doc.createElement)return null;
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const lists=new Map(),listFields=[['outline','會議大綱',0],['explanation','說明',1],['discussion','討論資料',1],['proposalMethod','辦法',1]];
  let last={},registry='',refreshing=false;
  const update=(key,value)=>{const node=$(key);node.value=value;change(node);};
  function renderList(field){const l=lists.get(field),host=$(field+'Items');const counts=[0,0,0,0];host.innerHTML=l.rows.map((r,i)=>{const mark=prefix(r.level,++counts[r.level]);for(let j=r.level+1;j<4;j++)counts[j]=0;return '<div class="point-row"><span class="point-marker">'+esc(mark)+'</span><textarea rows="2" aria-label="'+l.label+'第'+(i+1)+'項" data-point-text="'+field+'" data-index="'+i+'">'+esc(r.text)+'</textarea><div class="point-actions"><select aria-label="'+l.label+'第'+(i+1)+'項層級" data-point-level="'+field+'" data-index="'+i+'">'+[0,1,2,3].filter(n=>n>=l.base).map(n=>'<option value="'+n+'"'+(r.level===n?' selected':'')+'>'+['壹、','一、','（一）','1.'][n]+'</option>').join('')+'</select><span><button type="button" data-point-up="'+field+'" data-index="'+i+'" aria-label="上移'+l.label+'第'+(i+1)+'項"'+(i===0?' disabled':'')+'>↑</button><button type="button" data-point-remove="'+field+'" data-index="'+i+'" aria-label="刪除'+l.label+'第'+(i+1)+'項">×</button></span></div></div>';}).join('');}
  function commit(field,rerender=false){const l=lists.get(field);l.cache=serialize(l.rows,l.base);update(field,l.cache);if(rerender)renderList(field);}
  for(const [field,label,base]of listFields){const node=$(field),host=$(field+'Items');if(!node||!host)continue;node.hidden=true;lists.set(field,{label,base,rows:[],cache:null});host.addEventListener('input',e=>{if(e.target.dataset.pointText!==field)return;lists.get(field).rows[Number(e.target.dataset.index)].text=e.target.value;commit(field);});host.addEventListener('change',e=>{if(e.target.dataset.pointLevel!==field)return;lists.get(field).rows[Number(e.target.dataset.index)].level=Number(e.target.value);commit(field,true);});host.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const rows=lists.get(field).rows,i=Number(b.dataset.index);if(b.dataset.pointRemove===field)rows.splice(i,1);else if(b.dataset.pointUp===field&&i>0)[rows[i-1],rows[i]]=[rows[i],rows[i-1]];else return;commit(field,true);});$(field+'Add').addEventListener('click',()=>{const l=lists.get(field);l.rows.push({level:l.base,text:''});renderList(field);host.querySelectorAll('textarea')[l.rows.length-1].focus();});}
  $('outlinePresetAdd').addEventListener('click',()=>{const value=$('outlinePreset').value;if(!value)return;lists.get('outline').rows.push({level:0,text:value});commit('outline',true);});
  function choiceList(field,hostId){const host=$(hostId);if(!host)return;host.innerHTML=names(get()[field]).map((name,i)=>'<label class="selected-name"><input type="checkbox" checked data-name-field="'+field+'" data-name="'+esc(name)+'">'+esc(name)+'</label>').join('')||'<span class="field-hint">尚未選擇</span>';}
  function namesChange(field,name,checked){const s=get(),list=names(s[field]);update(field,(checked?[...new Set([...list,name])]:list.filter(n=>n!==name)).join('、'));if(field==='copyRecipients'){s.copyPeople=(s.copyPeople||[]).filter(p=>checked||p.name!==name);if(checked&&!s.copyPeople.some(p=>p.name===name)){const original=options.getParticipants().find(p=>p.name===name);if(original)s.copyPeople.push({...original,category:'copy'});}for(const p of s.participants||[])if(p.name===name)p.copy=checked;options.onRosterChange?.();}}
  for(const field of ['copyRecipients','coSigners']){$(field+'Add').addEventListener('click',()=>{const select=$(field+'Choice');if(select.value)namesChange(field,select.value,true);});$(field+'Selected').addEventListener('change',e=>{if(e.target.dataset.nameField===field)namesChange(field,e.target.dataset.name,e.target.checked);});}
  $('copyRecipientsManual').addEventListener('click',()=>{$('copyRecipients').hidden=!$('copyRecipients').hidden;if(!$('copyRecipients').hidden)$('copyRecipients').focus();});
  $('coSignersManual').addEventListener('click',()=>{$('coSigners').hidden=!$('coSigners').hidden;if(!$('coSigners').hidden)$('coSigners').focus();});
  $('bringActualRoster').addEventListener('click',()=>{const s=get();s.actualAttendees='';s.actualObservers='';s.attendanceCount='';s.expectedCount='';s.absentCount='';last={};refresh();update('actualAttendees',s.actualAttendees);});
  $('proposalDateFromMeeting').addEventListener('click',()=>{update('proposalDate',get().date);update('proposalTime',get().time);});
  $('issueDateFromMeeting').addEventListener('click',()=>update('issueDate',get().date));
  $('meetingNameBuild').addEventListener('click',()=>{const s=get(),d=text(s.date).match(/(?:\d{2,4})[年/.\-](\d{1,2})/),kind=$('meetingNamePreset').value;update('meetingName',[year(s)?year(s)+'年':'',d?+d[1]+'月':'','第'+$('meetingOrdinal').value+'次'+kind].join(''));if(!text(s.headerTitle)){const c=/學權/.test(kind)?'學生權益委員會':/經費/.test(kind)?'經費審查委員會':/程序/.test(kind)?'程序委員會':'學生議會';update('headerTitle',c);}});
  $('applyMinuteLevel').addEventListener('click',()=>{const node=$('minutesText'),value=node.value,start=value.lastIndexOf('\n',Math.max(0,node.selectionStart-1))+1,end=value.indexOf('\n',node.selectionEnd),stop=end<0?value.length:end,body=value.slice(start,stop).replace(/^[\s　]*(?:[壹貳參肆伍陸柒捌玖拾一二三四五六七八九十]+[、.]|[（(][一二三四五六七八九十\d]+[）)]|\d+[.、])\s*/,''),rank=Number($('minuteLevel').value);update('minutesText',value.slice(0,start)+prefix(rank,1)+body+value.slice(stop));node.focus();node.setSelectionRange(start,start+prefix(rank,1).length+body.length);});
  $('renumberMinutes').addEventListener('click',()=>update('minutesText',Paragraphs.plainText(get().minutesText)));
  function refresh(){if(refreshing)return;refreshing=true;try{const s=get();if(s.registryId!==registry){registry=s.registryId;last={};for(const l of lists.values())l.cache=null;}const people=options.getParticipants(),before=JSON.stringify([s.recipient,s.priority,s.meetingKind,s.proposalDate,s.proposalTime,s.issueNumber,s.actualAttendees,s.actualObservers,s.expectedCount,s.attendanceCount,s.absentCount,s.proposalUnit]);last=autofill(s,last,people);if(before!==JSON.stringify([s.recipient,s.priority,s.meetingKind,s.proposalDate,s.proposalTime,s.issueNumber,s.actualAttendees,s.actualObservers,s.expectedCount,s.attendanceCount,s.absentCount,s.proposalUnit]))options.onAutofill?.();for(const key of Object.keys(last))if($(key))$(key).value=s[key];
   for(const [field,l]of lists){if(l.cache!==s[field]){l.rows=items(s[field],l.base);l.cache=s[field];renderList(field);}}
   const directory=options.getDirectory(),values=names([...directory.map(p=>p.name),...directory.map(p=>p.unit),...people.map(p=>p.name)]);
   for(const field of ['copyRecipients','coSigners']){const select=$(field+'Choice'),prior=select.value,choices=field==='coSigners'?names([...directory.map(p=>p.name),...people.filter(p=>!isCopyOnly(p)).map(p=>p.name)]):values;select.innerHTML='<option value="">選擇'+(field==='coSigners'?'連署人':'副本')+'</option>'+choices.map(n=>'<option value="'+esc(n)+'">'+esc(n)+'</option>').join('');select.value=prior;choiceList(field,field+'Selected');}
   const years=names([year(s),String(new Date().getFullYear()-1911),String(new Date().getFullYear()-1912),String(new Date().getFullYear()-1910)]),y=$('headerYear');y.innerHTML='<option value="">依會議日期'+(year(s)?'（'+year(s)+'年）':'')+'</option>'+years.filter(Boolean).map(v=>'<option value="'+v+'">'+v+'年</option>').join('');y.value=s.headerYear||'';
   for(const field of ['headerTitle','proposalUnit']){const node=$(field),select=$(field+'Choice');if(node)node.value=s[field]||'';if(select){const found=Array.from(select.options).some(o=>o.value===s[field]);select.value=!s[field]?'':found?s[field]:'__custom__';if(node)node.hidden=found||!s[field];}}
  }finally{refreshing=false;}}
  return {refresh,copyChanged:(name,checked)=>namesChange('copyRecipients',name,checked)};
 }
 return Object.freeze({names,isCopy,isObserver,isCopyOnly,year,headerTitle,automaticIssueNumber,issueNumber,upgrade,autofill,items,serialize,mount});
});
