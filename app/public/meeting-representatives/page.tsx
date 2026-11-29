import {env} from 'cloudflare:workers';
import SiteFrame from '../../site-frame';
import {readRoster} from './roster';
import RosterSearch from './search';

export const metadata={title:'各會議學生代表名單｜北科大學生議會'};

export default function Page(){
  const config=env as unknown as Record<string,string>;
  let roster,unavailable=false;
  try{roster=readRoster(config.PUBLIC_MEETING_REPRESENTATIVES);}catch{unavailable=true;}
  return <SiteFrame title="各會議學生代表名單" note="依校級會議、委員會或代表姓名查詢，點選姓名可查看公開聯絡方式。">
    {roster?<RosterSearch roster={roster}/>:<p className="card" role="status">{unavailable?'名冊暫時無法讀取。':'目前尚未公告名冊。'}</p>}
  </SiteFrame>;
}
