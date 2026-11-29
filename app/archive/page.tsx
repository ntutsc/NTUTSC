import {env} from 'cloudflare:workers';
import {publicHttps} from '../portal-services';
import SiteFrame from '../site-frame';
import ArchivePanel from './panel';
export default function ArchivePage(){const sheet=publicHttps((env as unknown as Record<string,string>).COUNCIL_ARCHIVE_SHEET_URL);return <SiteFrame title="工作台雲端歸檔" note="將目前的議會業務資料及附件存入學校帳號的私人 Google Drive 資料夾。">{sheet&&<p><a href={sheet} target="_blank" rel="noreferrer">開啟學校雲端歸檔試算表清冊</a></p>}<ArchivePanel/></SiteFrame>;}
