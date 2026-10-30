import SiteFrame from '../../site-frame';
import RepresentativeDirectory from './representative-directory';
export const metadata={title:'學生代表聯絡方式｜北科大學生議會'};
export default function Page(){return <SiteFrame active="contacts" title="學生代表聯絡方式" note="查詢學生代表提供的聯絡信箱、電話與其他聯絡方式。"><RepresentativeDirectory/></SiteFrame>;}
