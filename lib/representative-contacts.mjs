const limit=(value,max)=>{if(value==null)return '';if(typeof value!=='string'||value.length>max||/[\x00-\x08\x0b-\x1f\x7f]/.test(value))throw Error('聯絡欄位格式不正確或內容過長。');return value.trim();};
export function cleanContact(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('聯絡資料格式不正確。');
 const data={role:limit(value.role,120),contactEmail:limit(value.contactEmail,254),phone:limit(value.phone,80),lineId:limit(value.lineId,100),instagram:limit(value.instagram,31).replace(/^@/,''),otherContact:limit(value.otherContact,2000)};
 if(data.lineId&&!/^@?[a-zA-Z0-9._-]+$/.test(data.lineId))throw Error('請填寫 LINE ID。');
 if(data.instagram&&!/^[a-zA-Z0-9._]{1,30}$/.test(data.instagram))throw Error('請填寫 Instagram 帳號。');
 if(data.contactEmail&&!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(data.contactEmail))throw Error('請填寫有效的公開聯絡信箱。');
 if(/[\r\n]/.test(data.phone)||/[\r\n]/.test(data.role))throw Error('職稱與電話請填在同一行。');
 return data;
}
export function contactProjection(member,record){
 const published=member.published||{};
 const data=cleanContact(record
   ? {lineId:published.lineId,instagram:published.instagram,...JSON.parse(record.data)}
   : published);
 return {name:member.name,...data,updated:record?.updated||''};
}
