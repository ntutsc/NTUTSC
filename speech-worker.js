/* Real Whisper inference runs in this worker. The selected audio never goes to a
 * remote inference API. First use downloads runtime and public model assets. */
'use strict';

const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';
const MODEL_IDS = Object.freeze({ tiny: 'onnx-community/whisper-tiny', base: 'onnx-community/whisper-base' });
const SAMPLE_RATE = 16000;
const BATCH_SECONDS = 120;
let busy = false;

function progress(stage, message, percent) {
  self.postMessage({ type: 'progress', stage, message, ...(Number.isFinite(percent) ? { progress: Math.max(0, Math.min(100, percent)) } : {}) });
}

function friendlyError(error, loading) {
  const detail = String(error && error.message || error || '');
  if (/memory|allocation|out of bounds|out of range/i.test(detail)) return '瀏覽器記憶體不足，請關閉其他分頁，改用快速模型或將錄音分段後重試。';
  if (loading || /fetch|network|load|404|403|CORS|backend|wasm/i.test(detail)) return '無法下載或啟動語音模型，請確認網路可連線至 Hugging Face 與 jsDelivr，再使用新版 Chrome 或 Edge 重試。';
  return '語音轉錄失敗，請改用快速模型或較短的 MP3／WAV 錄音重試。';
}

self.onmessage = async event => {
  const request = event.data || {};
  if (request.type !== 'transcribe') return;
  if (busy) { self.postMessage({ type: 'error', message: '轉錄程序忙碌中，請等候完成。' }); return; }
  busy = true;
  let loading = true;
  let transcriber;
  try {
    if (!(request.audio instanceof Float32Array) || request.audio.length === 0) throw new Error('Invalid audio input');
    const modelID = MODEL_IDS[request.model];
    if (!modelID) throw new Error('Invalid model');
    progress('loading', '正在下載本機轉錄程式；首次使用需要網路…');
    const { pipeline, env } = await import(TRANSFORMERS_URL);
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    // One WASM thread works without cross-origin isolation/COOP/COEP headers.
    env.backends.onnx.wasm.numThreads = 1;
    env.backends.onnx.wasm.proxy = false;
    const downloads = new Map();
    transcriber = await pipeline('automatic-speech-recognition', modelID, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: event => {
        if (event.status === 'progress' && Number.isFinite(event.total) && event.total > 0) {
          downloads.set(event.file, { loaded: Number(event.loaded) || 0, total: event.total });
          let loaded = 0;
          let total = 0;
          for (const entry of downloads.values()) { loaded += entry.loaded; total += entry.total; }
          const percent = total ? Math.round(loaded / total * 100) : undefined;
          progress('loading', `正在下載語音模型${percent === undefined ? '' : `：${percent}%`}（各模型檔案分別下載）…`, percent);
        } else if (event.status === 'done') {
          progress('loading', '模型檔案已下載，正在準備本機語音辨識…');
        } else if (event.status === 'initiate') {
          progress('loading', '正在載入語音模型。首次下載可能需要數分鐘…');
        }
      }
    });
    loading = false;
    const waveform = request.audio;
    const duration = waveform.length / SAMPLE_RATE;
    const batchSize = BATCH_SECONDS * SAMPLE_RATE;
    const batchCount = Math.ceil(waveform.length / batchSize);
    const chunks = [];
    const texts = [];
    // Each two-minute batch is further chunked by the official ASR pipeline into
    // 30-second windows with a 5-second stride. This bounds inference memory and
    // reports real completed audio instead of displaying a simulated timer.
    for (let index = 0; index < batchCount; index++) {
      const start = index * batchSize;
      const end = Math.min(start + batchSize, waveform.length);
      const offset = start / SAMPLE_RATE;
      progress('transcribing', `正在本機轉錄第 ${index + 1}／${batchCount} 段，請保留此分頁…`, index / batchCount * 100);
      const options = {
        task: 'transcribe',
        return_timestamps: true,
        chunk_length_s: 30,
        stride_length_s: 5,
        max_new_tokens: 448,
        do_sample: false
      };
      if (request.language === 'chinese' || request.language === 'english') options.language = request.language;
      const result = await transcriber(waveform.subarray(start, end), options);
      const text = String(result.text || '').trim();
      if (text) texts.push(text);
      if (Array.isArray(result.chunks)) {
        for (const chunk of result.chunks) {
          const chunkText = String(chunk.text || '').trim();
          if (!chunkText) continue;
          const stamps = Array.isArray(chunk.timestamp) ? chunk.timestamp : [0, null];
          const from = Number.isFinite(stamps[0]) ? offset + stamps[0] : offset;
          const to = Number.isFinite(stamps[1]) ? offset + stamps[1] : end / SAMPLE_RATE;
          chunks.push({ text: chunkText, timestamp: [Math.min(duration, from), Math.min(duration, Math.max(from, to))] });
        }
      } else if (text) {
        chunks.push({ text, timestamp: [offset, end / SAMPLE_RATE] });
      }
      progress('transcribing', `已轉錄 ${Math.min(Math.round(end / SAMPLE_RATE), Math.round(duration))}／${Math.round(duration)} 秒。`, (index + 1) / batchCount * 100);
    }
    self.postMessage({ type: 'complete', text: texts.join('\n\n'), chunks, duration });
  } catch (error) {
    self.postMessage({ type: 'error', message: friendlyError(error, loading) });
  } finally {
    // Main thread also terminates this worker on success, failure, and cancellation.
    if (transcriber) { try { await transcriber.dispose(); } catch (_) { /* cleanup only */ } }
    busy = false;
  }
};
