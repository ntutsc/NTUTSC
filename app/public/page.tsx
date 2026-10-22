import SiteFrame from '../site-frame';
import PublicReports from './public-reports';
export const metadata={title:'校級會議資訊公開｜臺北科技大學學生自治會'};
export default function PublicPage(){return <SiteFrame active="public" title="校級會議資訊公開" note="所有學生皆可免登入查閱公開摘要、會議資料與學生代表出席統計。"><PublicReports/></SiteFrame>}
