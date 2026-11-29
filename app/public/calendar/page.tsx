import {env} from 'cloudflare:workers';
import SiteFrame from '../../site-frame';
import Calendar from './calendar';
export const metadata={title:'會議時間查詢｜北科大學生議會'};
export default function Page(){
 const id=(env as unknown as Record<string,string>).COUNCIL_PUBLIC_CALENDAR_ID?.trim();
 return <SiteFrame active="council-calendar" title="會議時間查詢" note="選擇日期查閱議會的 Google 日曆，會議時間以臺灣時間顯示。">{id?<Calendar id={id}/>:<p className="card">議會尚未指定公開日曆。</p>}</SiteFrame>;
}
