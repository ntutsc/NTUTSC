import {env} from 'cloudflare:workers';
import {posterApplication, publicHttps, studentRightsService, venueService} from './portal-services';
import './portal.css';

const publicLinks = [
  ['/public/meeting-representatives','各會議學生代表名單','查詢各校級會議及委員會的學生代表'],
  ['/public/bills','議案查詢','依案號、關鍵字、委員會及審議狀態查詢'],
  ['/public/calendar','會議時間查詢','依日期查看議會 Google 日曆'],
  ['/public/regulations','法規資料庫','學生自治法規查閱入口'],
  ['/public/council','議會會議資訊','查閱議會及委員會公開的會議摘要與附件'],
  ['/public','校級會議資訊','閱讀學生代表提交並確認公開的回報'],
  ['/public/council/attendance','議會出席統計','依議員、委員會及日期查看個人出席率'],
  ['/public/attendance','校級會議出席統計','查看學生代表的個人出席與請假紀錄'],
];
const staffLinks = [
  ['/report','學生代表填報','回報會議、匯出文件與附件'],
  ['/meeting','會議六寶與會議紀錄','製作議事文件、歸檔及排程寄送'],
  ['/council-meetings','議會會議資料管理','核對摘要、名單與公開範圍'],
  ['/approval','電子公文簽核','送簽、審核與查閱歷程'],
  ['/report/access','名單與權限管理','維護代表資格及公開聯絡資訊'],
  ['/archive','雲端歸檔與清冊','管理員將工作台資料與附件存入學校 Google Drive'],
  ['/report/migrate','回報交接說明','搬移舊站資料與核對附件'],
];
function LinkGrid({links}:{links:string[][]}) {
  return <div className="desk-grid">{links.map(([href,title,detail])=><a key={href} href={href}><strong>{title}</strong><span>{detail}</span></a>)}</div>;
}
export default function Portal() {
  const settings=env as unknown as Record<string,string>;
  const live=publicHttps(settings.COUNCIL_LIVE_URL);
  return <div className="council-portal"><header className="desk-header"><a className="desk-brand" href="/"><img src="/brand/ntut-student-union-logo.png" alt=""/>北科大學生議會</a><nav aria-label="主要導覽"><a href="#services">學生服務</a><a href="#records">會議資訊</a><a href="#staff">成員工作區</a></nav></header>
    <main className="desk-main"><section className="desk-intro"><div><h1>議會工作台</h1><p>聯絡學生代表、申請校園服務，查閱會議與出席紀錄。</p><a className="desk-link" href="/public/representatives">依系所或社團找代表</a></div><aside aria-labelledby="live-heading"><h2 id="live-heading">會議直播</h2>{live?<a className="desk-link" href={live} target="_blank" rel="noreferrer">開啟會議直播</a>:<p>目前尚未公告直播連結。</p>}</aside></section>
    <section id="services"><h2>學生服務</h2><LinkGrid links={[
      ['/public/representatives','代表聯絡與分工','依姓名、主責系所或社團找聯絡窗口'],
      [studentRightsService,'學權案件進度追蹤與反映','向學生會反映學權問題，查詢案件處理進度'],
      [posterApplication,'B1 海報張貼申請','開啟學生自治會海報張貼申請表'],
      [venueService,'場地管理系統','開啟議會場地管理與借用入口'],
    ]}/></section><section id="records"><h2>會議資訊公開</h2><LinkGrid links={publicLinks}/></section>
    <section id="staff"><h2>成員工作區</h2><p>請使用已獲授權的帳號登入。</p><LinkGrid links={staffLinks}/></section>
    <footer><span>國立臺北科技大學學生議會</span><a href="mailto:ntut_sc@mail.ntut.edu.tw">聯絡議會</a></footer></main></div>;
}
