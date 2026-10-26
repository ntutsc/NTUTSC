import SiteFrame from '../../site-frame';
import PublicCouncil from './public-council';
export const metadata={title:'議會會議資訊公開｜北科大學生議會'};
export default function Page(){return <SiteFrame active="council-public" title="議會會議資訊公開" note="查閱議會與各委員會確認發布的會議摘要及公開資料。"><PublicCouncil/></SiteFrame>}
