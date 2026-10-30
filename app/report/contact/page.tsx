import SiteFrame from '../../site-frame';
import ReportGate from '../../report-gate';
import {getReportAccess} from '../../report-access';
import RepresentativeContactEditor from '../../representative-contact-editor';
export const dynamic='force-dynamic';
export const metadata={title:'我的聯絡方式｜學生代表',robots:{index:false,follow:false}};
export default async function Page(){const access=await getReportAccess();if(!access.user||!access.role)return <ReportGate user={access.user} returnTo="/report/contact"/>;return <SiteFrame title="學生代表聯絡方式" note="由代表本人或管理員維護公開聯絡方式。"><p><a href="/report">← 返回代表填報</a>{access.role==='admin'&&<> · <a href="/report/access#contacts">代表名單與聯絡管理 ↗</a></>}</p><RepresentativeContactEditor/></SiteFrame>;}
