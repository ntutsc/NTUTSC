import SiteFrame from '../../../site-frame';
import PublicCouncil from '../public-council';
export const metadata={title:'議會出席統計｜北科大學生議會'};
export default function Page(){return <SiteFrame active="council-attendance" title="議會出席統計" note="依承辦人核對並同意公開的實際出席資料統計，與校級會議代表統計分別呈現。"><PublicCouncil attendance/></SiteFrame>}
