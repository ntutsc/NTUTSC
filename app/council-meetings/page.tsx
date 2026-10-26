import '../report-module.css';
import SiteFrame from '../site-frame';
import CouncilManager from './manager';
export const metadata={title:'議會會議資料管理｜議會工作台'};
export default function Page(){return <div className="report-module"><SiteFrame active="council-manage" title="議會會議資料管理" note="儲存六寶與歷屆會議，核對公開摘要、附件及實際出席。"><CouncilManager/></SiteFrame></div>}
