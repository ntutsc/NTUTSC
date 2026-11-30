import {env} from 'cloudflare:workers';
import {readRoster} from '../public/meeting-representatives/roster';
import Studio from '../studio';
import {getReportAccess,directoryMembers,reportAuthorName} from '../report-access';
import ReportGate from '../report-gate';
export const dynamic='force-dynamic';
export const metadata={title:'學生代表填報區｜校級會議資訊回報及公開',robots:{index:false,follow:false}};
export default async function ReportPage(){const access=await getReportAccess();if(!access.role||!access.user)return <ReportGate user={access.user}/>;
 const members=await directoryMembers();
 const name=await reportAuthorName(access.user,members);
 const published=readRoster((env as unknown as Record<string,string>).PUBLIC_MEETING_REPRESENTATIVES);
 const names=[...new Set(members.map(m=>m.name.trim()).filter(Boolean))];
 const meetings=(published?.meetings||[]).map(m=>({name:m.title,note:m.note,names:[...new Set(m.members.map(([n])=>n.trim()).filter(n=>names.includes(n)))]}));
 return <Studio roster={{year:published?.year||'',names,meetings}} user={{name,email:access.user.email}} admin={access.role==='admin'}/>;
}
