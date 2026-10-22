// ESM consumer of the same browser-only transfer store used by the meeting page.
// No meeting implementation or source document content is loaded into this module.
const DATABASE='council-meeting-transfers-v1',STORE='transfers';
function validId(id){return typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id);}
function storage(mode,action){return new Promise((resolve,reject)=>{
 if(!globalThis.indexedDB)return reject(Error('此瀏覽器不支援暫存文件，請使用新版瀏覽器。'));
 const opening=indexedDB.open(DATABASE,1);opening.onupgradeneeded=()=>opening.result.createObjectStore(STORE,{keyPath:'id'});opening.onerror=()=>reject(Error('無法開啟暫存文件。'));
 opening.onsuccess=()=>{const db=opening.result,tx=db.transaction(STORE,mode);let request;try{request=action(tx.objectStore(STORE));}catch(e){db.close();reject(e);return;}tx.oncomplete=()=>{db.close();resolve(request.result);};tx.onabort=tx.onerror=()=>{db.close();reject(Error('文件暫存未完成，原始資料仍保留。'));};};
});}
export const put=packet=>storage('readwrite',store=>store.put(packet));
export const get=id=>{if(!validId(id))throw Error('暫存文件識別碼無效。');return storage('readonly',store=>store.get(id));};
export const remove=id=>storage('readwrite',store=>store.delete(id));
export function validate(packet){
 if(!packet||packet.schema!=='meeting-approval-transfer'||![1,2].includes(packet.version)||!validId(packet.id)||!packet.draft||!Array.isArray(packet.files)||packet.files.length<1||packet.files.length>12)throw Error('暫存文件資料不完整，請重新上傳。');
 if(packet.files.some(f=>!(f.blob instanceof Blob)||!f.blob.size||f.blob.size>10485760||typeof f.name!=='string'||!f.name||f.name.length>500||/[\r\n/\\\u0000-\u001f\u007f]/.test(f.name)||!/^[a-f0-9]{64}$/.test(f.sha256)))throw Error('暫存檔案資料不完整，請重新上傳。');
 return packet;
}
export default {put,get,remove,validate};
