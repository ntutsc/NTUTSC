export type AccessMember={email:string;name:string;state?:string};
export function normalizeEmail(value:unknown){return typeof value==='string'?value.trim().toLowerCase():''}
export function validEmail(value:string){return value.length<=254&&/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(value)}
function array(value:unknown):unknown[]{try{const data=typeof value==='string'?JSON.parse(value):null;return Array.isArray(data)?data:[]}catch{return []}}
export function adminEmails(value:unknown){return array(value).map(normalizeEmail).filter(validEmail)}
export function seedMembers(value:unknown):AccessMember[]{return array(value).flatMap((item:any)=>{const email=normalizeEmail(item?.email);return validEmail(email)&&typeof item.name==='string'?[{email,name:item.name.slice(0,80)}]:[]})}
export function accessRole(email:string,admins:string[],seeds:AccessMember[],override?:{state:string}|null){const normalized=normalizeEmail(email);if(!validEmail(normalized))return null;if(admins.includes(normalized))return 'admin';if(override)return override.state==='active'?'representative':null;return seeds.some(m=>m.email===normalized)?'representative':null}
