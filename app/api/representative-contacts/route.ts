import {env} from 'cloudflare:workers';
import {publishedDirectory,sessionMembers} from '../../../lib/session-directory.mjs';
import {and,eq} from 'drizzle-orm';
import {getDb} from '../../../db';
import {representativeContacts} from '../../../db/schema';
import {getReportAccess,accessDenied,listReportAccess,privateHeaders} from '../../report-access';
import {normalizeEmail} from '../../access-policy';
import {cleanContact,contactProjection} from '../../../lib/representative-contacts.mjs';
async function directoryMembers(){
 const config=env as unknown as Record<string,string>;
 const roster=publishedDirectory(config.PUBLIC_REPRESENTATIVE_DIRECTORY,config.PUBLIC_REPRESENTATIVE_SOCIALS);
 return sessionMembers(await listReportAccess(),roster) as Array<{name:string;email:string;state:string;published?:{contactEmail:string;phone:string;departments:string[];clubs:string[]}}>;
}
export async function GET(req:Request){
 const publicView=new URL(req.url).searchParams.get('public')==='1',access=publicView?null:await getReportAccess();
 if(access&&(!access.user||!access.role))return accessDenied(access);
 const members=await directoryMembers(),admin=access?.role==='admin';
 const visible=publicView||admin?members:members.filter(m=>m.email===normalizeEmail(access!.user!.email));
 const rows=publicView||admin?await getDb().select().from(representativeContacts):await getDb().select().from(representativeContacts).where(eq(representativeContacts.email,normalizeEmail(access!.user!.email)));
 const rightsContactEmail=normalizeEmail((env as unknown as Record<string,string>).STUDENT_RIGHTS_CONTACT_EMAIL || '');
 const profiles=visible.map(m=>{const row=rows.find(r=>r.email===m.email),safe={...contactProjection(m,row),departments:m.published?.departments||[],clubs:m.published?.clubs||[]};return {...safe,isRightsContact:!!rightsContactEmail&&normalizeEmail(m.published?.contactEmail||m.email)===rightsContactEmail,...(publicView?{}:{email:m.email,revision:row?.revision||0})};});
 if(publicView) profiles.sort((a,b)=>Number(b.isRightsContact)-Number(a.isRightsContact));
 return Response.json(publicView?profiles:{admin,profiles},{headers:privateHeaders});
}
export async function POST(req:Request){
 if(req.headers.get('origin')!==new URL(req.url).origin)return Response.json({error:'請從本網站更新聯絡方式。'},{status:403,headers:privateHeaders});
 const access=await getReportAccess();if(!access.user||!access.role)return accessDenied(access);
 let input:any,data:any;try{const raw=await req.text();if(raw.length>8000)throw Error('資料過長。');input=JSON.parse(raw);if(!input||typeof input!=='object'||Array.isArray(input)||typeof input.email!=='string'||!Number.isSafeInteger(input.revision)||input.revision<0)throw Error('資料格式不正確。');data=cleanContact(input.contact);}catch(e:any){return Response.json({error:e.message||'資料格式不正確。'},{status:400,headers:privateHeaders});}
 const email=normalizeEmail(input.email);if(access.role!=='admin'&&email!==normalizeEmail(access.user.email))return Response.json({error:'只能修改自己的聯絡方式。'},{status:403,headers:privateHeaders});
 const member=(await directoryMembers()).find(m=>m.email===email&&m.state==='active');if(!member)return Response.json({error:'此帳號目前不是有效學生代表。'},{status:403,headers:privateHeaders});
 const [old]=await getDb().select().from(representativeContacts).where(eq(representativeContacts.email,email));if((old?.revision||0)!==input.revision)return Response.json({error:'聯絡資料已更新，請重新載入後核對。'},{status:409,headers:privateHeaders});
 // 舊分頁送出的表單缺少社群欄位，保留當前設定。
 const previous=contactProjection(member,old);
 for(const key of ['lineId','instagram'] as const){
   if(!Object.hasOwn(input.contact,key)) data[key]=previous[key];
 }
 const updated=new Date().toISOString(),values={email,revision:input.revision+1,data:JSON.stringify(data),updated};
 if(old){const changed=await getDb().update(representativeContacts).set(values).where(and(eq(representativeContacts.email,email),eq(representativeContacts.revision,input.revision))).returning({email:representativeContacts.email});if(!changed.length)return Response.json({error:'聯絡資料已更新，請重新載入後核對。'},{status:409,headers:privateHeaders});}
 else try{await getDb().insert(representativeContacts).values(values);}catch{return Response.json({error:'聯絡資料可能已建立，請重新載入後核對。'},{status:409,headers:privateHeaders});}
 return Response.json({profile:{...contactProjection(member,values),email,revision:values.revision}},{headers:privateHeaders});
}
