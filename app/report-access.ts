import {env} from 'cloudflare:workers';
import {eq} from 'drizzle-orm';
import {getDb} from '../db';
import {reportAccess} from '../db/schema';
import {getChatGPTUser} from './chatgpt-auth';
import {accessRole,adminEmails,normalizeEmail,seedMembers} from './access-policy';
export function accessConfig(){const config=env as unknown as Record<string,unknown>;return {admins:adminEmails(config.REPORT_ADMIN_EMAILS),seeds:seedMembers(config.REPORT_REPRESENTATIVES)}}
export async function getReportAccess(){const user=await getChatGPTUser();if(!user)return {user:null,role:null};const {admins,seeds}=accessConfig();const email=normalizeEmail(user.email);if(admins.includes(email))return {user,role:'admin' as const};const [override]=await getDb().select().from(reportAccess).where(eq(reportAccess.email,email));return {user,role:accessRole(email,admins,seeds,override)}}
export async function reportAuthorName(user:{email:string;displayName:string}){const member=(await listReportAccess()).find(m=>m.email===normalizeEmail(user.email)&&m.state==='active');return member?.name||user.displayName;}
export const privateHeaders={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
export function accessDenied(access:Awaited<ReturnType<typeof getReportAccess>>){return Response.json({error:access.user?'此帳號未取得所需權限，請聯絡管理員。':'請先登入學生代表帳號。'},{status:access.user?403:401,headers:privateHeaders})}
export async function listReportAccess(){const {seeds,admins}=accessConfig();const rows=await getDb().select().from(reportAccess);const members=new Map(seeds.filter(s=>!admins.includes(s.email)).map(s=>[s.email,{...s,state:'active',source:'原代表名單',updated:''}]));for(const row of rows)if(!admins.includes(row.email))members.set(row.email,{email:row.email,name:row.name,state:row.state,source:'管理員設定',updated:row.updated});return [...members.values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-Hant'))}
