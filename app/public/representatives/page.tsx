import SiteFrame from '../../site-frame';
import RepresentativeDirectory from './representative-directory';
export const metadata={title:'學生代表聯絡方式｜北科大學生議會'};
export default function Page(){return <SiteFrame active="contacts" title="學生代表聯絡方式" note="按系所或社團名稱找到主責代表，直接寄信或致電。"><p><a href="/public/meeting-representatives">依校級會議查詢學生代表名單</a></p><RepresentativeDirectory/></SiteFrame>;}
