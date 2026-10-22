/* Browser-only transcription. Audio is decoded locally and transferred to our worker;
 * only the open-source runtime/model files are downloaded from the Internet. */
(function () {
  'use strict';

  const SAMPLE_RATE = 16000;
  const scriptURL = document.currentScript && document.currentScript.src;
  const workerURL = new URL('speech-worker.js', scriptURL || document.baseURI).href;
  const MEDIA_EXTENSIONS = /\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|webm|mp4|mov|mkv|m4v)$/i;
  let active = false;

  function fail(message, name) {
    const error = new Error(message);
    if (name) error.name = name;
    return error;
  }

  function aborted() {
    return fail('已取消轉錄。', 'AbortError');
  }

  function checkAbort(signal) {
    if (signal && signal.aborted) throw aborted();
  }

  function supportReason() {
    if (location.protocol === 'file:') {
      return '請使用線上網站網址開啟，再選擇影音檔進行轉錄。';
    }
    if (!window.Worker || !window.WebAssembly || !(window.AudioContext || window.webkitAudioContext)) {
      return '此瀏覽器不支援裝置內語音轉錄，請使用新版 Chrome 或 Edge 開啟。';
    }
    return '';
  }

  // Stops waiting immediately on cancel; native decodeAudioData itself has no abort API.
  // Its context is closed by the caller and a late decode result is discarded.
  function bounded(promise, signal, ms, message, cancel) {
    return new Promise((resolve, reject) => {
      let done = false;
      let timer;
      const finish = (callback, value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        callback(value);
      };
      const onAbort = () => {
        if (cancel) cancel();
        finish(reject, aborted());
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        if (cancel) cancel();
        finish(reject, fail(message));
      }, ms);
      Promise.resolve(promise).then(value => finish(resolve, value), error => finish(reject, error));
      if (signal && signal.aborted) onAbort();
    });
  }

  function readFile(file, signal, notify) {
    const reader = new FileReader();
    const promise = new Promise((resolve, reject) => {
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(fail('無法讀取這個檔案，請重新選擇。'));
      reader.onabort = () => reject(aborted());
      reader.onprogress = event => {
        if (event.lengthComputable) notify({ stage: 'reading', message: '正在讀取錄音或錄影檔…', progress: event.loaded / event.total * 100 });
      };
      reader.readAsArrayBuffer(file);
    });
    return bounded(promise, signal, 60000, '讀取檔案逾時，請縮小檔案後重試。', () => reader.abort());
  }

  // Metadata avoids decoding a known oversized meeting into memory. Some formats
  // have no finite duration in their header; they are checked again after decoding.
  function inspectDuration(file, signal) {
    return new Promise((resolve, reject) => {
      const media = document.createElement(/^video\//.test(file.type) || /\.(mp4|mov|mkv|m4v|webm)$/i.test(file.name) ? 'video' : 'audio');
      const url = URL.createObjectURL(file);
      let timer;
      let done = false;
      const finish = (error) => {
        if (done) return;
        done = true;
        const duration = media.duration;
        clearTimeout(timer);
        media.onloadedmetadata = null;
        media.onerror = null;
        if (signal) signal.removeEventListener('abort', onAbort);
        media.removeAttribute('src');
        try { media.load(); } catch (_) { /* cleanup only */ }
        URL.revokeObjectURL(url);
        if (error) reject(error);
        else resolve(Number.isFinite(duration) && duration > 0 ? duration : null);
      };
      const onAbort = () => finish(aborted());
      media.preload = 'metadata';
      media.onloadedmetadata = () => finish();
      media.onerror = () => finish();
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => finish(), 8000);
      if (signal && signal.aborted) onAbort();
      else media.src = url;
    });
  }

  function validateDuration(duration) {
    if (!Number.isFinite(duration) || duration <= 0) throw fail('檔案沒有可辨識的音訊，請檢查檔案內容。');
  }

  async function mono16k(buffer, signal, notify, contextJob) {
    const mono = new Float32Array(buffer.length);
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    // Small batches yield back to the UI so cancellation stays responsive.
    for (let start = 0; start < mono.length; start += 320000) {
      checkAbort(signal);
      const end = Math.min(start + 320000, mono.length);
      for (let i = start; i < end; i++) {
        let value = 0;
        for (const channel of channels) value += channel[i];
        mono[i] = value / channels.length;
      }
      if (end < mono.length) await new Promise(resolve => setTimeout(resolve, 0));
    }
    checkAbort(signal);
    if (buffer.sampleRate === SAMPLE_RATE) return mono;

    const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OfflineContext) throw fail('此瀏覽器無法將錄音轉成 16 kHz，請改用新版 Chrome 或 Edge。');
    notify({ stage: 'decoding', message: '正在將音訊轉成轉錄所需的格式…' });
    const offline = new OfflineContext(1, Math.ceil(buffer.duration * SAMPLE_RATE), SAMPLE_RATE);
    contextJob.offline = offline;
    const sourceBuffer = offline.createBuffer(1, mono.length, buffer.sampleRate);
    sourceBuffer.copyToChannel(mono, 0);
    const source = offline.createBufferSource();
    source.buffer = sourceBuffer;
    source.connect(offline.destination);
    source.start();
    const rendered = await bounded(offline.startRendering(), signal, 120000, '轉換音訊逾時，請先轉成 MP3 或 WAV 後重試。', () => { try { source.stop(); } catch (_) { /* already stopped */ } });
    contextJob.offline = null;
    checkAbort(signal);
    return rendered.getChannelData(0).slice();
  }

  function recognize(audio, duration, model, language, signal, notify) {
    return new Promise((resolve, reject) => {
      let worker;
      let blobURL;
      let timer;
      let loadTimer;
      let settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(loadTimer);
        if (signal) signal.removeEventListener('abort', onAbort);
        if (worker) worker.terminate();
        if (blobURL) URL.revokeObjectURL(blobURL);
        if (error) reject(error);
        else resolve(value);
      };
      const onAbort = () => finish(aborted());
      const watchdog = (stage) => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(fail(stage === 'transcribing'
          ? '這一段音訊處理超過 15 分鐘，可能是電腦資源不足。請改用快速模型或縮短音訊再試。'
          : '轉錄模型載入停滯，請檢查網路是否能連線至 Hugging Face 與 jsDelivr，再重新嘗試。')), stage === 'transcribing' ? 15 * 60000 : 3 * 60000);
      };
      try {
        if (typeof window.MEETING_SPEECH_WORKER_SOURCE === 'string' && window.MEETING_SPEECH_WORKER_SOURCE.trim()) {
          blobURL = URL.createObjectURL(new Blob([window.MEETING_SPEECH_WORKER_SOURCE], { type: 'text/javascript' }));
          worker = new Worker(blobURL, { type: 'module', name: 'meeting-transcription' });
        } else {
          worker = new Worker(workerURL, { type: 'module', name: 'meeting-transcription' });
        }
      } catch (_) {
        finish(fail('無法啟動轉錄，請重新整理線上網站，並允許瀏覽器執行網頁工作程序；建議使用新版 Chrome 或 Edge。'));
        return;
      }
      worker.onmessage = event => {
        const data = event.data || {};
        if (data.type === 'progress') {
          if (data.stage === 'transcribing') { clearTimeout(loadTimer); loadTimer = null; }
          watchdog(data.stage);
          notify({ stage: data.stage, message: data.message, ...(Number.isFinite(data.progress) ? { progress: data.progress } : {}) });
        } else if (data.type === 'complete') {
          finish(null, { text: String(data.text || '').trim(), chunks: Array.isArray(data.chunks) ? data.chunks : [], duration });
        } else if (data.type === 'error') {
          finish(fail(data.message || '轉錄失敗，請改用較短的 MP3 或 WAV 檔案重試。'));
        }
      };
      worker.onerror = event => {
        if (event.preventDefault) event.preventDefault();
        finish(fail('轉錄程式無法啟動或執行，請確認網路可連線至 jsDelivr 與 Hugging Face，並使用新版 Chrome 或 Edge。'));
      };
      worker.onmessageerror = () => finish(fail('轉錄資料傳送失敗，請縮短音訊後重試。'));
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      if (signal && signal.aborted) { onAbort(); return; }
      watchdog('loading');
      loadTimer = setTimeout(() => finish(fail('模型載入超過 15 分鐘，請檢查網路後重試。')), 15 * 60000);
      try {
        worker.postMessage({ type: 'transcribe', audio, duration, model, language }, [audio.buffer]);
      } catch (_) {
        finish(fail('無法將音訊交給轉錄程序，請重新選擇檔案後再試。'));
      }
    });
  }

  async function transcribe(file, options) {
    options = options || {};
    const signal = options.signal;
    checkAbort(signal);
    const reason = supportReason();
    if (reason) throw fail(reason);
    if (active) throw fail('已有轉錄正在進行，請先取消或等候完成。');
    if (!(file instanceof Blob) || typeof file.name !== 'string') throw fail('請先選擇錄音或錄影檔。');
    if (!file.size) throw fail('這個檔案是空的，請重新選擇。');
    if (!/^(audio|video)\//.test(file.type) && !MEDIA_EXTENSIONS.test(file.name)) throw fail('請選擇音訊或影片檔，例如 MP3、WAV、M4A、MP4 或 WebM。');
    const model = options.model || 'tiny';
    const language = options.language || 'chinese';
    if (!['tiny', 'base'].includes(model)) throw fail('請選擇快速或標準轉錄模型。');
    if (!['chinese', 'english', 'auto'].includes(language)) throw fail('請選擇中文、英文或自動辨識語言。');
    const notify = event => { if (typeof options.onProgress === 'function') { try { options.onProgress(event); } catch (_) { /* UI callbacks cannot interrupt cleanup. */ } } };
    const contextJob = { context: null, offline: null };
    const closeContext = () => {
      if (contextJob.context && contextJob.context.state !== 'closed') contextJob.context.close().catch(() => {});
    };
    active = true;
    try {
      notify({ stage: 'preparing', message: '正在檢查檔案。錄音內容只在這台裝置處理。' });
      const knownDuration = await inspectDuration(file, signal);
      checkAbort(signal);
      if (knownDuration) validateDuration(knownDuration);
      const bytes = await readFile(file, signal, notify);
      checkAbort(signal);
      notify({ stage: 'decoding', message: '正在讀取音訊軌與轉換格式…' });
      const Context = window.AudioContext || window.webkitAudioContext;
      try { contextJob.context = new Context({ sampleRate: SAMPLE_RATE }); }
      catch (_) { contextJob.context = new Context(); }
      let decoded;
      try {
        decoded = await bounded(contextJob.context.decodeAudioData(bytes), signal, 120000, '音訊解碼逾時，請將檔案轉成 MP3 或 WAV 後重試。', closeContext);
      } catch (error) {
        checkAbort(signal);
        if (/逾時/.test(error.message || '')) throw error;
        throw fail('瀏覽器無法讀取此檔案的音訊。影片須含受支援的音軌；請先轉成 MP3、WAV 或 M4A 後再試。');
      }
      checkAbort(signal);
      validateDuration(decoded.duration);
      if (!decoded.numberOfChannels || decoded.numberOfChannels > 8) throw fail('音訊聲道格式不受支援，請先轉成一般單聲道或雙聲道錄音。');
      const duration = decoded.duration;
      const audio = await mono16k(decoded, signal, notify, contextJob);
      decoded = null;
      closeContext();
      checkAbort(signal);
      notify({ stage: 'loading', message: '首次使用需下載語音模型；下載完成後在此裝置轉錄，不需 API 金鑰。' });
      const result = await recognize(audio, duration, model, language, signal, notify);
      checkAbort(signal);
      if (!result.text) throw fail('沒有辨識到可用的語音內容，請確認錄音有聲音，或改用標準模型重試。');
      notify({ stage: 'complete', message: '轉錄完成，請校對人名、數字與決議內容。', progress: 100 });
      return result;
    } finally {
      closeContext();
      contextJob.offline = null;
      active = false;
    }
  }

  window.MeetingSpeech = Object.freeze({
    transcribe,
    get supported() { return !supportReason(); },
    get supportReason() { return supportReason(); },
    limits: Object.freeze({ maxBytes: null, maxDuration: null, sampleRate: SAMPLE_RATE })
  });
})();
