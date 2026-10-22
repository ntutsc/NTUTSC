import SiteFrame from '../../site-frame';
import {AttendancePanel} from '../../attendance-panel';
export const metadata={title:'學生代表出席統計｜校級會議資訊公開'};
export default function AttendancePage(){return <SiteFrame active="attendance" title="學生代表出席統計" note="所有學生皆可查閱。僅計入已提交、已確認並同意公開的出席紀錄。"><AttendancePanel/></SiteFrame>}
