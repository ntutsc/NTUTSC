import SiteFrame from '../../site-frame';
import BillSearch from './search';
export const metadata={title:'議案查詢｜北科大學生議會'};
export default function Page(){return <SiteFrame active="council-bills" title="議案查詢" note="查閱議會及各委員會已公開的案由、審議狀態與決議。"><BillSearch/></SiteFrame>;}
