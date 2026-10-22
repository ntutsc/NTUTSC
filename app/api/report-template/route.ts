import {getReportAccess,accessDenied} from '../../report-access';
import {meetingAssetResponse} from '../../../server/meeting-assets.mjs';
export const dynamic='force-dynamic';
export async function GET(request:Request){const access=await getReportAccess();if(!access.user||!access.role)return accessDenied(access);return meetingAssetResponse(request,'templates/council-report-base.docx');}
