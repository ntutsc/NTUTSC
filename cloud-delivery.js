(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MeetingCloudDelivery = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  const REQUIRED_ACCOUNT = 'ntut_sc@mail.ntut.edu.tw';
  const SIGN_IN_URL = '/signin-with-chatgpt?return_to=/';
  const CONNECT_URL = '/api/google/connect';
  const validKey = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const clean = (value, max = 2000) => typeof value === 'string' ? value.slice(0, max) : '';
  const timestamp = value => typeof value === 'number' && Number.isFinite(value) && Number.isFinite(new Date(value).getTime()) ? new Date(value).toISOString() : clean(value, 100);
  function folderURL(value) {
    try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'drive.google.com' && !url.port && !url.username && !url.password && /^\/drive\/(?:u\/\d+\/)?folders\/[A-Za-z0-9_-]+\/?$/.test(url.pathname) ? url.href : ''; } catch (_) { return ''; }
  }
  function accountStatus(raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    const account = clean(raw.account, 320), configured = raw.configured === true, signedIn = raw.signedIn === true;
    const connected = configured && signedIn && raw.connected === true && account.toLowerCase() === REQUIRED_ACCOUNT;
    return { configured, signedIn, connected, account, requiredAccount: REQUIRED_ACCOUNT, canSend: connected && raw.canSend === true, cloudReady:connected && raw.cloudReady===true, registryReady:connected && raw.registryReady===true, signInUrl: SIGN_IN_URL, connectUrl: CONNECT_URL, message: clean(raw.message || raw.error && raw.error.message) };
  }
  function dispatchResult(raw, key, httpStatus) {
    raw = raw && typeof raw === 'object' ? raw : {};
    const state = raw.state && typeof raw.state === 'object' ? raw.state : raw;
    if (state.fingerprint && state.fingerprint !== key) return { fingerprint: key, status: 'uncertain', phase: 'uncertain', safeToRetry: false, message: '伺服器回報的識別碼不符，請查詢寄件結果，勿重複寄送。' };
    const phase = clean(state.status, 40);
    let status = phase === 'sent' && raw.ok !== false ? 'sent' : ['processing', 'archiving'].includes(phase) ? 'processing' : phase === 'archived' ? 'archived' : phase === 'failed' ? 'failed' : 'uncertain';
    if (httpStatus === 404) status = 'not_found';
    const message = clean(state.message || raw.message || raw.error && raw.error.message || state.error && state.error.message);
    return { fingerprint: key, status, phase: phase || status, folderUrl: folderURL(state.folderUrl), messageId: clean(state.messageId, 500), sentAt: timestamp(state.sentAt), updatedAt: timestamp(state.updatedAt), duplicate: state.duplicate === true, deliveryMode: state.deliveryMode === 'drive_link' ? 'drive_link' : 'attachments', safeToRetry: ['failed', 'archived'].includes(status) && state.safeToRetry === true, message };
  }
  function diagnosticsResult(raw, httpStatus) {
    raw = raw && typeof raw === 'object' ? raw : {};
    const knownErrors = { SIGN_IN_REQUIRED:'請先登入網站，再檢查 Google 連線。', GOOGLE_NOT_CONFIGURED:'網站的 Google 連線設定尚未完成，請由管理者確認。', ORIGIN_FORBIDDEN:'請回到本網站，再按「檢查 Google 連線」。', METHOD_NOT_ALLOWED:'連線檢查尚未就緒，請重新整理網頁再試。', SERVICE_UNAVAILABLE:'暫時無法取得檢查結果，請稍後再試。' };
    const code = typeof raw.error === 'string' ? raw.error : raw.error && raw.error.code;
    if ((raw.ok === false && !Array.isArray(raw.services) && !Array.isArray(raw.endpoints)) || code || httpStatus >= 400) { const known=Object.prototype.hasOwnProperty.call(knownErrors,code);return {ok:false,services:[],errorCode:known ? code : '',message:known ? knownErrors[code] : knownErrors.SERVICE_UNAVAILABLE}; }
    // Accept only these four names and safe classifications; provider details
    // and unexpected response fields never reach the page or project backup.
    const input = Array.isArray(raw.services) ? raw.services : Array.isArray(raw.endpoints) ? raw.endpoints.map(item=>({...item,service:String(item && item.endpoint || '').toLowerCase()})) : [];
    const services = ['token','profile','drive','gmail'].map(service=>{
      const item=input.find(item=>item && item.service===service) || {};
      const category=item.category==='http_response'?'':item.category==='network_or_runtime'?'network':item.category==='unexpected_redirect'?'redirect':item.category;
      return {service,reachable:item.reachable===true,httpStatus:Number.isInteger(item.httpStatus) && item.httpStatus>=100 && item.httpStatus<=599 ? item.httpStatus : null,category:['timeout','network','runtime','redirect',''].includes(category)?category:'runtime'};
    });
    const ok=raw.ok===true && services.every(item=>item.reachable && item.category==='');
    return {ok,services,errorCode:'',message:ok?'Google 各項服務目前可連線。連線檢查不代表已完成帳號授權，請以上方承辦人連線狀態為準。':'部分 Google 服務暫時無法連線。請稍後再檢查，或先下載資料包保留工作。'};
  }
  function createClient(options) {
    options = options || {};
    const requestFetch = options.fetch || ((...args) => root.fetch(...args));
    const Form = options.FormData || root.FormData, Controller = options.AbortController || root.AbortController;
    const timers = { set: options.setTimeout || ((handler, delay) => root.setTimeout(handler, delay)), clear: options.clearTimeout || (timer => root.clearTimeout(timer)) };
    async function request(url, method, body, timeoutMs) {
      const controller = Controller ? new Controller() : null;
      const timer = controller && timers.set ? timers.set(() => controller.abort(), options.timeoutMs || timeoutMs || (method === 'POST' ? 600000 : 30000)) : null;
      try {
        const response = await requestFetch(url, { method, credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, ...(body ? { body } : {}), ...(controller ? { signal: controller.signal } : {}) });
        let data; try { data = await response.json(); } catch (_) { throw new Error('網站未回傳可確認的寄送結果。'); }
        return { data, httpStatus: response.status || (response.ok ? 200 : 500) };
      } finally { if (timer && timers.clear) timers.clear(timer); }
    }
    return Object.freeze({
      async status() { const { data } = await request('/api/google/status', 'GET'); return accountStatus(data); },
      async diagnostics() { const {data,httpStatus}=await request('/api/google/diagnostics','POST',undefined,30000);return diagnosticsResult(data,httpStatus); },
      async lookup(key) {
        if (!validKey(key)) throw new Error('寄送識別碼無效。');
        const { data, httpStatus } = await request('/api/google/dispatch/status?key=' + encodeURIComponent(key), 'GET');
        return dispatchResult(data, key, httpStatus);
      },
      async dispatch(packaged, settings) {
        settings = settings || {};
        const payload = packaged && packaged.dispatchPayload, key = packaged && packaged.fingerprint;
        if (!validKey(key) || !payload || payload.idempotencyKey !== key || payload.requestedAccount !== REQUIRED_ACCOUNT) throw new Error('寄送資料包識別碼或指定帳號不符。');
        const descriptors = [...(Array.isArray(payload.documents) ? payload.documents : []), ...(Array.isArray(payload.materials) ? payload.materials : [])];
        if (!Form || !Array.isArray(payload.documents) || !Array.isArray(payload.materials) || !Array.isArray(packaged.files) || payload.documents.length !== 6 || descriptors.length !== packaged.files.length || descriptors.length > 106) throw new Error('六寶與附件資料包不完整。');
        let total = 0;
        for (let index = 0; index < descriptors.length; index++) {
          const file = packaged.files[index], descriptor = descriptors[index];
          if (!file || !(file.blob instanceof root.Blob) || file.blob.size !== descriptor.size || file.name !== descriptor.name || /[\r\n/\\]/.test(file.name) || file.blob.size > 10 * 1024 * 1024) throw new Error('資料包檔案與清單不符，請重新準備。');
          total += file.blob.size;
        }
        if (total > 28 * 1024 * 1024) throw new Error('寄送資料包超過 28 MB。');
        const form = new Form(); form.append('manifest', JSON.stringify(payload));
        packaged.files.forEach((file,index) => { const type=descriptors[index].type; const blob=typeof type==='string' && type!==file.blob.type ? new root.Blob([file.blob],{type}) : file.blob; form.append('files',blob,file.name); });
        if (payload.preparedPdfs || packaged.pdfFiles) {
          if (payload.pdfFontPolicy !== 'DFKai-SB+TimesNewRoman-v1' || !Array.isArray(payload.preparedPdfs) || payload.preparedPdfs.length !== 6 || !Array.isArray(packaged.pdfFiles) || packaged.pdfFiles.length !== 6) throw new Error('指定字型 PDF 資料不完整，尚未寄送。');
          for (let index=0;index<6;index++) { const file=packaged.pdfFiles[index],descriptor=payload.preparedPdfs[index];if(!(file.blob instanceof root.Blob)||file.name!==descriptor.name||file.blob.size!==descriptor.size||file.blob.size>10*1024*1024||/[\r\n/\\]/.test(file.name))throw new Error('指定字型 PDF 與清單不符，尚未寄送。');total+=file.blob.size;form.append('pdfs',file.blob,file.name); }
          if (total>28*1024*1024)throw new Error('Word、PDF 與會議附件合計超過 28 MB，請縮小附件。');
        }
        if (typeof settings.onProgress === 'function') settings.onProgress({ stage: 'uploading', message: '正在上傳六寶與附件，並等待雲端歸檔及寄送結果…' });
        try {
          const { data, httpStatus } = await request('/api/google/dispatch', 'POST', form);
          return dispatchResult(data, key, httpStatus);
        } catch (_) {
          return { fingerprint: key, status: 'uncertain', phase: 'uncertain', safeToRetry: false, message: '連線中斷或等待逾時，寄送結果尚未確認。請查詢結果並檢查 Gmail 寄件備份，勿重複寄送。' };
        }
      }
    });
  }
  const client = createClient();
  return Object.freeze({ REQUIRED_ACCOUNT, SIGN_IN_URL, CONNECT_URL, validKey, folderURL, accountStatus, dispatchResult, diagnosticsResult, createClient, status: client.status, diagnostics: client.diagnostics, lookup: client.lookup, dispatch: client.dispatch });
});
