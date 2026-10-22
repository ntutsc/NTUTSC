/* Dedicated module worker. Only runtime and model assets are fetched;
 * all meeting drafts and reference excerpts stay on this device. */
'use strict';
function versionedLocalModuleURL(workerURL) {
  const moduleURL = new URL('ai-polish.js', workerURL);
  moduleURL.search = new URL(workerURL).search;
  return moduleURL.href;
}
let active = false;
self.onmessage = async event => {
  const message = event && event.data || {};
  if (message.type !== 'polish' && message.type !== 'organize') return;
  if (active) { self.postMessage({ type: 'error', message: 'AI 正在潤飾其他內容，請稍候。' }); return; }
  active = true;
  let api;
  try {
    // This local module has no network side effects. External imports happen
    // only after the user explicitly starts a polish request.
    await import(versionedLocalModuleURL(self.location.href));
    api = self.MeetingAI;
    if (message.type === 'organize') api.normalizeOrganizeRequest(message.request); else api.normalizeRequest(message.request);
    self.postMessage({ type: 'progress', stage: 'loading', message: '正在載入本機 AI 程式與模型；稿件不會傳到伺服器…' });
    let adapter = null;
    if (!message.forceWasm && self.navigator && self.navigator.gpu) {
      let timer;
      try {
        adapter = await Promise.race([
          self.navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }),
          new Promise(resolve => { timer = setTimeout(() => resolve(null), 5000); })
        ]);
      } catch (_) { /* GPU unavailable: no ORT state exists yet, so WASM is safe. */ }
      finally { clearTimeout(timer); }
    }
    const device = adapter ? 'webgpu' : 'wasm';
    const dtype = api.selectDtype(device, adapter);
    const download = dtype === 'q4f16' ? '0.6' : '1.0';
    self.postMessage({ type: 'progress', stage: 'loading', message: (adapter ? '已啟用圖形加速' : '使用一般本機模式') + '，正在準備約 ' + download + ' GB 模型；首次可能需要數分鐘…' });
    let convertToTraditional;
    try { convertToTraditional = api.createTraditionalConverter(await import(api.OPENCC_URL)); }
    catch (_) { throw new Error('無法載入繁體字形轉換程式，請確認網路後重試。原文保持不變。'); }
    const runtime = await import(api.RUNTIME_URL);
    const engine = api.createEngine(runtime, { device, adapter, convertToTraditional });
    const result = await engine[message.type](message.request, progress => self.postMessage({ type: 'progress', ...progress }));
    self.postMessage({ type: 'complete', ...result });
  } catch (error) {
    self.postMessage({ type: 'error', retryOnWasm: !!(error && error.retryOnWasm), message: api ? api.friendlyError(error, false) : '無法載入本機 AI 程式，請重新整理後再試。原文保持不變。' });
  } finally {
    active = false;
  }
};
