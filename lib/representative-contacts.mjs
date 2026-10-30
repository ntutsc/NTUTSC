const limit=(value,max)=>{if(value==null)return '';if(typeof value!=='string'||value.length>max||/[\x00-\x08\x0b-\x1f\x7f]/.test(value))throw Error('聯絡欄位格式不正確或內容過長。');return value.trim();};
export function cleanContact(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('聯絡資料格式不正確。');
 const data={role:limit(value.role,120),contactEmail:limit(value.contactEmail,254),phone:limit(value.phone,80),otherContact:limit(value.otherContact,2000)};
 if(data.contactEmail&&!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(data.contactEmail))throw Error('請填寫有效的公開聯絡信箱。');
 if(/[\r\n]/.test(data.phone)||/[\r\n]/.test(data.role))throw Error('職稱與電話請填在同一行。');
 return data;
}
export function contactProjection(member,record){const data=cleanContact(record?JSON.parse(record.data):{});return {name:member.name,role:data.role,contactEmail:data.contactEmail,phone:data.phone,otherContact:data.otherContact,updated:record?.updated||''};}
