import SiteFrame from '../../site-frame';
import {getReportAccess,listReportAccess} from '../../report-access';
import ReportGate from '../../report-gate';
import AccessManager from './access-manager';
import RepresentativeContactEditor from '../../representative-contact-editor';
export const dynamic='force-dynamic';
export const metadata={title:'填報權限管理｜校級會議資訊回報及公開',robots:{index:false,follow:false}};
export default async function AccessPage(){const access=await getReportAccess();if(!access.user||!access.role)return <ReportGate user={access.user} returnTo="/report/access"/>;if(access.role!=='admin')return <SiteFrame title="填報權限管理" note="僅限網站管理員操作。"><section className="card empty"><h2>你沒有權限管理名單</h2><a className="outlined" href="/report">返回學生代表填報區</a></section></SiteFrame>;return <SiteFrame title="學生代表填報權限" note="以代表實際登入 ChatGPT 的信箱核對身分。變更後會在下一次開啟填報頁或儲存時生效。"><AccessManager initial={await listReportAccess()}/><RepresentativeContactEditor/></SiteFrame>}
