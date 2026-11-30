import {meetingMatch,type ReportMeeting} from './meeting-roster';
export type EmailCandidate={key:string,label:string,value:string,evidence:string};
export function parseMeetingEmail(input:string,meetings:ReportMeeting[]):{candidates:EmailCandidate[],warnings:string[]}{
 const text=input.slice(0,60000).replace(/\r\n/g,'\n').replace(/[\u200b\ufeff]/g,'');const candidates:EmailCandidate[]=[];const warnings:string[]=[];
 const add=(key:string,label:string,value:string,evidence:string)=>{if(value&&!candidates.some(c=>c.key===key))candidates.push({key,label,value:value.trim(),evidence:evidence.trim().slice(0,350)})};
 const subject=text.match(/^(?:主旨|主題|Subject)\s*[:：]\s*(.+)$/im);const meetingLine=text.match(/^(?:會議名稱|開會事由|會議事由)\s*[:：]\s*(.+)$/m);
 const title=meetingLine?.[1]||subject?.[1]?.replace(/^(?:(?:Re|Fw|Fwd)\s*:\s*)+/gi,'').replace(/^[【\[]?(?:開會通知|會議通知)[】\]]?\s*[:：]?\s*/,'');
 if(title)add('title','會議名稱',title,meetingLine?.[0]||subject![0]);
 const known=meetingMatch(title||text,meetings);if(known)add('meetingType','會議類別',known.name,known.name);
 const lines=text.split('\n');const dateLines=lines.filter(l=>/(?:開會|會議|日[期時]|時間|訂於|定於|謹訂)/.test(l)&&!/^\s*(?:寄件|寄送|發文|Sent|Date:)/i.test(l));
 const found:{date:string,line:string}[]=[];for(const line of dateLines){for(const m of line.matchAll(/(?:(民國|西元)\s*)?(\d{2,4})\s*(?:年|[\/.\-])\s*(\d{1,2})\s*(?:月|[\/.\-])\s*(\d{1,2})\s*日?/g)){let y=Number(m[2]);if(m[1]==='民國'||y<1911)y+=1911;const mo=Number(m[3]),day=Number(m[4]);const date=new Date(Date.UTC(y,mo-1,day));if(y>=2000&&y<=2150&&date.getUTCFullYear()===y&&date.getUTCMonth()===mo-1&&date.getUTCDate()===day)found.push({date:[y,String(mo).padStart(2,'0'),String(day).padStart(2,'0')].join('-'),line})}}
 const dates=[...new Set(found.map(x=>x.date))];if(dates.length===1)add('date','會議日期',dates[0],found[0].line);else if(dates.length>1)warnings.push('內文含多個可能的會議日期，請手動核對，不自動選擇。');else warnings.push('未找到可確認的完整會議日期，請手動填寫；不會把寄信日期當成開會日期。');
 const timeLines=dateLines.filter(l=>/\d{1,2}\s*[:：時]/.test(l));const times:{value:string,line:string}[]=[];
 for(const line of timeLines){let period='';for(const m of line.matchAll(/(上午|下午|晚上|中午)?\s*(\d{1,2})\s*[:：時]\s*(\d{1,2})?\s*分?/g)){if(m[1])period=m[1];let h=Number(m[2]),min=Number(m[3]||0);if(['下午','晚上'].includes(period)&&h<12)h+=12;if(period==='上午'&&h===12)h=0;if(period==='中午'&&h<11)h+=12;if(h<=23&&min<=59)times.push({value:String(h).padStart(2,'0')+':'+String(min).padStart(2,'0'),line})}}
 if(times.length>0&&times.length<=2){add('start','開始時間',times[0].value,times[0].line);if(times.length===2)add('end','結束時間',times[1].value,times[1].line)}else if(times.length>2)warnings.push('內文包含多組時間，請手動確認起訖時間。');
 const labels:[string,string,RegExp][]=[['location','會議地點',/^(?:開會地點|會議地點|地點)\s*[:：]\s*(.+)$/m],['organizer','主辦單位',/^(?:主辦單位|承辦單位)\s*[:：]\s*(.+)$/m],['chair','會議主席',/^(?:會議主席|主席|主持人)\s*[:：]\s*(.+)$/m],['contact','承辦窗口',/^(?:承辦人|聯絡人|承辦窗口)\s*[:：]\s*(.+)$/m]];
 for(const [key,label,re] of labels){const m=text.match(re);if(m)add(key,label,m[1],m[0])}
 const link=[...text.matchAll(/https:\/\/[^\s<>"）)]+/g)].map(m=>m[0].replace(/[，。、；;]+$/g,''));if(link.length)add('agendaLink','議程／資料連結',Array.from(new Set(link)).slice(0,12).join('\n'),'內文明示的 HTTPS 連結（請逐一確認用途）');
 if(/會前會/.test(title||''))add('kind','會議階段','會前會',title!);else if(/協調會|專案會/.test(title||''))add('kind','會議階段','專案或協調會',title!);
 warnings.push('僅辨識明示欄位；不會推定代表出席、發言、投票或會議決議。原始郵件內文不會自動保存或公開。');return {candidates,warnings};
}
