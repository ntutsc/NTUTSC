import {env} from 'cloudflare:workers';
import SiteFrame from '../../site-frame';
import {publicHttps} from '../../portal-services';
export const metadata={title:'法規資料庫｜北科大學生議會'};
export default function Page(){
 const url=publicHttps((env as unknown as Record<string,string>).COUNCIL_REGULATIONS_URL);
 return <SiteFrame active="council-regulations" title="法規資料庫" note="學生自治法規查閱入口。"><section className="card">{url?<a href={url} target="_blank" rel="noreferrer">開啟法規資料庫</a>:<p>資料庫建置中，正式上線後可在這裡查閱法規。</p>}</section></SiteFrame>;
}
