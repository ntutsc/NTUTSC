import {AppError, ensureSameOrigin, errorResponse, GOOGLE_ARCHIVE_SCOPES, GOOGLE_REGISTRY_SCOPES, REQUIRED_GOOGLE_ACCOUNT, requireGoogleConnection} from './google-auth.mjs';
import {archiveSpreadsheetId,indexArchive} from './archive-index.mjs';
import {workspaceAccess} from './workspace-access.mjs';

const tables = [
  'workspace','documents','document_numbers','report_access','reports','report_files',
  'representative_contacts','council_meetings','council_meeting_files','meeting_dispatch_jobs',
  'meeting_dispatch_schedules','meeting_registry_sources','meeting_number_reservations',
  'meeting_archive_folders','google_dispatch_roots','report_sessions'
];
const journal = '__council_internal__/drive-archive.json';
const api = 'https://www.googleapis.com/drive/v3/files';
const owner = REQUIRED_GOOGLE_ACCOUNT;
const conflict = () => new AppError('ARCHIVE_BUSY','另一個視窗正在歸檔，請稍後繼續。',409);
const csvCell = value => '"' + String(value).replace(/^[=+@\-\t\r]/,"'$&").replaceAll('"','""') + '"';

export function createDriveArchive({authorize=requireGoogleConnection, access=workspaceAccess, transport=fetch}={}) {
  return async function handle(request,env) {
    let release;
    try {
      if (!(await access(request,env)).admin) throw new AppError('FORBIDDEN','請以議會管理員登入。',403);
      const before = await env.BUCKET.get(journal);
      const state = before ? await before.json() : null;
      const view = s => ({status:s?.done?'completed':s?'running':'ready', items:s?.entries.length||0,
        folder:s?.folderCreated?'https://drive.google.com/drive/folders/'+s.folder:'',at:s?.at||''});
      const reply=s=>Response.json(view(s),{headers:{'Cache-Control':'private, no-store'}});
      if(request.method==='GET') return reply(state);
      if(request.method!=='POST') return new Response(null,{status:405});
      ensureSameOrigin(request);
      const action = new URL(request.url).searchParams.get('action');
      if(!['start','continue'].includes(action)) throw new AppError('BAD_ACTION','歸檔操作不正確。',400);
      if(action==='continue'&&(!state||state.done)) return reply(state);
      if(action==='start'&&state&&!state.done) return reply(state);
      const root=env.COUNCIL_ARCHIVE_FOLDER_ID;
      if(!root) throw new AppError('NO_FOLDER','尚未設定校方歸檔資料夾。',409);
      const spreadsheet=archiveSpreadsheetId(env.COUNCIL_ARCHIVE_SHEET_URL);
      const ctx=await authorize(request,env,{requiredScopes:spreadsheet?GOOGLE_REGISTRY_SCOPES:GOOGLE_ARCHIVE_SCOPES});
      if(ctx.account!==owner) throw new AppError('ACCOUNT','歸檔帳號與指定學校信箱不符。',403);
      const call=async (url,init={},accepted=[])=>{
        const r=await transport(url,{...init,headers:{Authorization:'Bearer '+ctx.accessToken,...init.headers}});
        if(!r.ok&&!accepted.includes(r.status)) throw new AppError('DRIVE_ERROR','雲端硬碟回應 '+r.status+'，請確認授權並重試。',502);
        return r;
      };
      const meta=async id=>(await call(api+'/'+encodeURIComponent(id)+'?fields=id,name,parents,owners(emailAddress),mimeType,trashed,shared')).json();
      const privateFolder=async (id,parent)=>{
        const m=await meta(id);
        if(m.trashed||m.shared===true||m.mimeType!=='application/vnd.google-apps.folder'||!m.owners?.some(o=>o.emailAddress===owner)||(parent&&!m.parents?.includes(parent)))
          throw new AppError('FOLDER_ACCESS','歸檔必須使用學校帳號擁有且僅限本人存取的資料夾。',403);
      };
      await privateFolder(root);
      const ids=async(count)=>(await (await call(api+'/generateIds?count='+count+'&space=drive')).json()).ids;
      let previous=before;
      const save=async next=>{
        const options={onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'}};
        delete next.leaseUntil;
        if(!await env.BUCKET.put(journal,JSON.stringify(next),options)) throw conflict();
        release=null;
        return reply(next);
      };
      if(action==='start') {
        const [folder,nextId]=await ids(2);
        return save({at:new Date().toISOString(),folder,nextId,folderCreated:false,table:0,row:0,after:'',entries:[],done:false});
      }
      if(state.leaseUntil>Date.now()) throw conflict();
      const cleanJournal=JSON.stringify({...state,leaseUntil:0});
      const lease=await env.BUCKET.put(journal,JSON.stringify({...state,leaseUntil:Date.now()+300000}),{onlyIf:{etagMatches:before.etag}});
      if(!lease)throw conflict();
      previous=lease;
      release=()=>env.BUCKET.put(journal,cleanJournal,{onlyIf:{etagMatches:lease.etag}});
      const create=async(id,name,parent,mimeType)=>{
        const r=await call(api+'?fields=id',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({id,name,parents:[parent],mimeType})},[409]);
        if(r.status===409){const m=await meta(id);if(m.trashed||m.shared||!m.owners?.some(o=>o.emailAddress===owner)||m.name!==name||m.mimeType!==mimeType||!m.parents?.includes(parent))throw conflict();}
      };
      if(!state.folderCreated) {
        await create(state.folder,'工作台歸檔 '+state.at,root,'application/vnd.google-apps.folder');
        state.folderCreated=true;return save(state);
      }
      await privateFolder(state.folder,root);
      let source,name,type,body,size,count=1;
      if(state.table<tables.length){
        source=tables[state.table];
        const page=await env.DB.prepare('SELECT rowid AS archive_cursor,* FROM '+source+' WHERE rowid>? ORDER BY rowid LIMIT 1').bind(state.row).first();
        if(!page){state.table++;state.row=0;return save(state);}
        state.row=page.archive_cursor;delete page.archive_cursor;
        if(source==='meeting_dispatch_jobs') delete page.lock_token;
        name=source+'-'+state.row+'.json';type='application/json';
        body=JSON.stringify({table:source,row:page});
      }else if(!state.configuration){
        name='工作台名單設定.json';source='工作台設定';type='application/json';
        const keys=['REPORT_REPRESENTATIVES','REPORT_ADMIN_EMAILS','WORKSPACE_ADMIN_EMAILS','PUBLIC_REPRESENTATIVE_DIRECTORY','PUBLIC_REPRESENTATIVE_SOCIALS','STUDENT_RIGHTS_CONTACT_EMAIL','PUBLIC_MEETING_REPRESENTATIVES','COUNCIL_LIVE_URL'];
        body=JSON.stringify(Object.fromEntries(keys.filter(k=>env[k]).map(k=>[k,env[k]])));
        state.configuration=true;
      }else if(!state.filesDone){
        const page=await env.BUCKET.list({limit:1,...(state.after?{startAfter:state.after}:{})});
        const key=page.objects[0]?.key;
        if(!key){state.filesDone=true;return save(state);}
        state.after=key;
        if(key===journal)return save(state);
        const object=await env.BUCKET.get(key);
        if(!object)throw new AppError('FILE_CHANGED','附件在讀取期間已變更，請重試。',409);
        source=key;name='附件-'+state.entries.length+'-'+key.split('/').pop().slice(0,140);
        type=object.httpMetadata?.contentType||'application/octet-stream';body=object.body;size=object.size;
      }else{
        source='清冊';name='歸檔清冊.csv';type='text/csv';
        body='\uFEFF'+[['資料來源或附件鍵值','歸檔檔名','位元組','Google Drive 連結'],...state.entries].map(row=>row.map(csvCell).join(',')).join('\r\n');
        count=0;
      }
      const length=size??new TextEncoder().encode(body).length;
      await create(state.nextId,name,state.folder,type);
      if(length){
        const started=await call('https://www.googleapis.com/upload/drive/v3/files/'+state.nextId+'?uploadType=resumable',
          {method:'PATCH',headers:{'X-Upload-Content-Type':type,'X-Upload-Content-Length':String(length)}});
        const session=new URL(started.headers.get('Location'));
        if(session.origin!=='https://www.googleapis.com') throw new AppError('UPLOAD_URL','Google 上傳位置無法確認。',502);
        const completed=await call(session.href,{method:'PUT',headers:{'Content-Type':type,'Content-Length':String(length)},body});
        if(![200,201].includes(completed.status))throw new AppError('INCOMPLETE','檔案尚未完整上傳。',502);
      }
      const receipt=await (await call(api+'/'+state.nextId+'?fields=id,size,webViewLink')).json();
      if(receipt.id!==state.nextId||Number(receipt.size)!==length) throw new AppError('SIZE_MISMATCH','雲端檔案大小尚未核對成功。',502);
      if(count){state.entries.push([source,name,length,receipt.webViewLink||'https://drive.google.com/open?id='+receipt.id]);[state.nextId]=await ids(1);}
      else {
        if(spreadsheet) {
          const sheet=await meta(spreadsheet);
          if(sheet.trashed||sheet.shared||sheet.mimeType!=='application/vnd.google-apps.spreadsheet'||!sheet.parents?.includes(root)||!sheet.owners?.some(o=>o.emailAddress===owner))
            throw new AppError('INVALID_INDEX','清冊需在指定校方私人資料夾內。',403);
          await indexArchive(call,spreadsheet,state,receipt.webViewLink||'https://drive.google.com/open?id='+receipt.id);
        }
        state.done=true;
      }
      return save(state);
    }catch(error){if(release)await release().catch(()=>{});return errorResponse(error);}
  };
}
export const driveArchive=createDriveArchive();
