import Studio from '../studio';
import {getReportAccess,reportAuthorName} from '../report-access';
import ReportGate from '../report-gate';
export const dynamic='force-dynamic';
export const metadata={title:'學生代表填報區｜校級會議資訊回報及公開',robots:{index:false,follow:false}};
export default async function ReportPage(){const access=await getReportAccess();if(!access.role||!access.user)return <ReportGate user={access.user}/>;return <Studio user={{name:await reportAuthorName(access.user),email:access.user.email}} admin={access.role==='admin'}/>}
