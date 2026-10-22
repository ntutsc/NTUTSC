// Import only creates a draft and attaches originals. It never submits, signs,
// records attendance, changes permissions or sends mail.
export async function importMeetingPacket(packet,payload,options) {
  const fetcher=options.fetch||globalThis.fetch;
  async function json(url,init){const response=await fetcher(url,{cache:'no-store',...init});const value=await response.json();if(!response.ok)throw Error(value.error||'簽核草稿建立未完成。');return value;}
  let current={...packet,draft:payload};
  const created=await json('/api/council',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'create',payload,transferId:packet.id})});
  current.docId=created.id;await options.put(current);options.onPacket?.(current);
  const read=()=>json('/api/council?id='+encodeURIComponent(created.id));
  let document=(await read()).doc;
  for(let index=0;index<current.files.length;index++){
    const file=current.files[index];
    if(document.payload.attachments.some(attachment=>attachment.name===file.name&&attachment.hash===file.sha256&&attachment.size===file.blob.size))continue;
    if(!['draft','returned'].includes(document.status))throw Error('既有文件已進入簽核，請先開啟文件核對；不會修改已送審版本。');
    options.onProgress?.('正在保存原始附件 '+(index+1)+'／'+current.files.length+'：'+file.name);
    const form=new FormData();form.append('id',created.id);form.append('revision',String(document.revision));form.append('file',file.blob,file.name);
    await json('/api/council',{method:'POST',body:form});document=(await read()).doc;
  }
  await options.remove(current.id);return {document,duplicate:created.duplicate===true};
}
