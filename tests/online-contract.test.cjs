const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const publicSourceFiles = ['app.js', 'document-paragraphs.js', 'core.js', 'documents.js', 'speech.js', 'speech-worker.js', 'stamps.js', 'template-rules.js', 'template-reference.js'];

test('線上頁面所有外掛腳本及樣式都能從同一網站的相對路徑載入，且順序正確', () => {
  const html = read('index.html');
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/g)].map(match => match[1]);
  const styles = [...html.matchAll(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/g)].map(match => match[1]);
  const base = 'https://meeting-studio.example.test/';
  const assetPath = asset => decodeURIComponent(new URL(asset, base).pathname).slice(1);
  const scriptPaths = scripts.map(assetPath);
  assert.ok(scripts.length >= 8);
  for (const asset of scripts.concat(styles)) {
    assert.doesNotMatch(asset, /^(?:[a-z]+:|\/)/i, asset);
    assert.ok(!asset.split('/').includes('..'), asset);
    assert.ok(fs.statSync(path.join(root, assetPath(asset))).isFile(), asset);
  }
  for (const required of ['core.js', 'documents.js', 'speech.js', 'stamps.js', 'template-rules.js', 'template-reference.js', 'native-docx.js', 'cloud-sources.js', 'workspace-tools.js', 'ai-services.js', 'pdf-fonts.js', 'council-bridge.js']) {
    assert.ok(scriptPaths.includes(required), required);
    assert.ok(scriptPaths.indexOf(required) < scriptPaths.indexOf('app.js'), required);
  }
  assert.ok(scriptPaths.indexOf('vendor/jszip.min.js') < scriptPaths.indexOf('native-docx.js'));
  assert.ok(scriptPaths.indexOf('personnel.js') < scriptPaths.indexOf('cloud-sources.js'));
  assert.ok(scriptPaths.indexOf('personnel-import.js') < scriptPaths.indexOf('cloud-sources.js'));
});

test('所有本機腳本與樣式以同一版號載入，避免新版頁面混用舊快取', () => {
  const html = read('index.html');
  const release = html.match(/線上版 (v\d+(?:\.\d+)*)/);
  const releaseDate = html.match(/\?v=(\d{8})-v\d/);
  assert.ok(release, 'The page must display its deployed release');
  assert.ok(releaseDate, 'The release must have a dated asset identifier');
  const references = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["'][^>]*>/g)].map(match => match[1]).filter(asset => /\.(?:js|css)(?:[?#]|$)/.test(asset));
  assert.ok(references.length >= 11, 'Versioning must cover scripts and styles');
  for (const asset of references) {
    const url = new URL(asset, 'https://meeting-studio.example.test/');
    assert.equal(url.origin, 'https://meeting-studio.example.test', asset);
    assert.equal(url.searchParams.get('v'), releaseDate[1] + '-' + release[1], asset);
    assert.deepEqual([...url.searchParams.keys()], ['v'], asset);
    assert.equal(url.hash, '', asset);
  }
});

test('整合頁面沒有遺漏或重複的靜態欄位與操作元件', () => {
  const html = read('index.html');
  const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'Duplicate DOM IDs');
  const defined = new Set(ids);
  const used = [...read('app.js').matchAll(/\$\(['"]([^'"]+)['"]\)/g)].map(match => match[1]);
  for (const id of used) assert.ok(defined.has(id), `Missing #${id}`);
  for (const id of ['mediaFile', 'startTranscription', 'cancelTranscription', 'downloadDocx', 'downloadAllDocx', 'exportProject', 'projectFile', 'stampEditor']) assert.ok(defined.has(id), id);
});

test('原有文件與影音仍在瀏覽器處理，雲端功能只走明確授權的獨立寄送模組', () => {
  const html = read('index.html');
  const app = read('app.js');
  for (const [name, source] of [['index.html', html], ...publicSourceFiles.map(name => [name, read(name)])]) {
    assert.doesNotMatch(source, /localhost|127\.0\.0\.1|\/api\/documents|fetch\(['"]\/health|啟動會議工具\.cmd|本機啟動器/i, name);
    assert.doesNotMatch(source, /sendBeacon\s*\(|new\s+(?:XMLHttpRequest|WebSocket|EventSource)\s*\(/, name);
  }
  assert.doesNotMatch(app, /\bfetch\s*\(/, 'Cloud requests must remain in the bounded cloud-delivery module');
  assert.match(app, /indexedDB\.open\(/);
  assert.match(app, /localStorage\.setItem\(/);
  assert.ok(/MeetingNativeDocx\.generate\(type,\s*exportData\)/.test(app), 'Export must call the in-browser Word engine');
  assert.doesNotMatch(html, /<form\b[^>]*\baction\s*=/i);
});

test('雲端資料模組僅以不帶憑證與會議內容的 GET 讀取資料，不接受呼叫者改成 POST', async () => {
  const cloud = require('../cloud-sources.js');
  const source = read('cloud-sources.js');
  assert.doesNotMatch(source, /sendBeacon\s*\(|new\s+(?:XMLHttpRequest|WebSocket|EventSource)\s*\(/);
  assert.doesNotMatch(source, /method\s*:\s*['"](?:POST|PUT|PATCH|DELETE)['"]/i);
  const requests = [];
  const privateMeeting = 'SECRET_MEETING_CONTENT_NEVER_SEND';
  for (const kind of ['personnel', 'numbers']) {
    const url = 'https://example.org/' + kind + '.csv';
    await cloud.load(url, {
      kind,
      // Unsupported caller options must never reach the remote request.
      method: 'POST', body: privateMeeting, headers: { Authorization: privateMeeting },
      meetingData: { minutesText: privateMeeting, attachments: [privateMeeting] },
      fetch: async (href, options) => {
        requests.push({ href, options });
        const csv = kind === 'personnel' ? '姓名,職稱\n測試人員,測試職務\n' : '會議字號,會議名稱\nTEST001,測試會議\n';
        const bytes = Buffer.from(csv, 'utf8');
        return { ok: true, status: 200, url: href,
          headers: { get: name => name === 'content-type' ? 'text/csv; charset=utf-8' : null },
          arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
      }
    });
  }
  assert.equal(requests.length, 2, 'Each refresh must make only one source request.');
  for (let i = 0; i < requests.length; i += 1) {
    const { href, options } = requests[i];
    assert.equal(href, 'https://example.org/' + ['personnel', 'numbers'][i] + '.csv');
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.deepEqual(Object.keys(options).sort(), ['method', 'credentials', 'cache', 'referrerPolicy', 'signal', 'headers'].sort());
    assert.deepEqual(Object.keys(options.headers), ['Accept']);
    assert.equal(options.body, undefined);
    assert.equal(JSON.stringify({ href, options }).includes(privateMeeting), false, 'Private meeting content must not enter source requests.');
  }
});

test('影音只保留於操作期間，草稿與專案備份不包含原始影音', () => {
  const app = read('app.js');
  const snapshotBody = app.slice(app.indexOf('function snapshot('), app.indexOf('async function openStorage('));
  assert.doesNotMatch(snapshotBody, /\bmediaFile\b|\bmediaURL\b/);
  assert.match(app, /URL\.createObjectURL\(file\)/);
  assert.match(app, /URL\.revokeObjectURL\(mediaURL\)/);
  assert.match(app, /不含影音檔/);
  assert.match(read('index.html'), /(?:此|目前)瀏覽器/);
});

test('模型在裝置的工作程序執行，不依賴跨來源隔離或遠端轉錄 API', () => {
  const speech = read('speech.js');
  const worker = read('speech-worker.js');
  assert.match(speech, /new URL\('speech-worker\.js',\s*scriptURL \|\| document\.baseURI\)/);
  assert.match(speech, /new Worker\(workerURL,\s*\{\s*type:\s*'module'/);
  assert.match(speech, /worker\.postMessage\(\{ type: 'transcribe', audio, duration, model, language \}, \[audio\.buffer\]\)/);
  assert.match(worker, /https:\/\/cdn\.jsdelivr\.net\/npm\/@huggingface\/transformers@3\.8\.1\/dist\/transformers\.min\.js/);
  assert.match(worker, /env\.backends\.onnx\.wasm\.numThreads = 1/);
  assert.match(worker, /device:\s*'wasm'/);
  assert.match(worker, /env\.allowLocalModels = false/);
  for (const [name, source] of [['speech.js', speech], ['speech-worker.js', worker]]) {
    assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|sendBeacon\s*\(|api\.openai\.com|Authorization\s*:/, name);
    assert.doesNotMatch(source, /crossOriginIsolated\s*(?:===?|!==?)\s*(?:true|false)/, name);
  }
});

test('標準 HTTPS 瀏覽器可啟動轉錄，離線檔案網址提供線上開啟提示', () => {
  function load(protocol) {
    const window = { Worker: class {}, WebAssembly, AudioContext: class {} };
    const context = vm.createContext({ window, document: { currentScript: { src: 'https://meetings.example.test/tool/speech.js' }, baseURI: 'https://meetings.example.test/tool/' }, location: { protocol }, URL, Float32Array, Blob, AbortController, clearTimeout, setTimeout });
    vm.runInContext(read('speech.js'), context);
    return window.MeetingSpeech;
  }
  const online = load('https:');
  assert.equal(online.supported, true);
  assert.equal(online.supportReason, '');
  assert.deepEqual({ ...online.limits }, { maxBytes: null, maxDuration: null, sampleRate: 16000 });
  const file = load('file:');
  assert.equal(file.supported, false);
  assert.match(file.supportReason, /線上網站/);
});

test('工作程序保留真實音訊分段與時間戳訊息協定；推論輸入只交給本機模型', async () => {
  const messages = [], batches = [];
  const env = { backends: { onnx: { wasm: {} } } };
  let disposed = false, loaded;
  const transcriber = Object.assign(async (audio, options) => {
    batches.push({ audio, options });
    return { text: `第${batches.length}段`, chunks: [{ text: `第${batches.length}段`, timestamp: [0, 1] }] };
  }, { dispose: async () => { disposed = true; } });
  const pipeline = async (task, model, options) => { loaded = { task, model, options }; return transcriber; };
  const self = { postMessage: message => messages.push(message) };
  const context = vm.createContext({ self, Float32Array, Map, __runtime: { pipeline, env } });
  const source = read('speech-worker.js').replace('await import(TRANSFORMERS_URL)', 'await Promise.resolve(__runtime)');
  vm.runInContext(source, context);
  const audio = new Float32Array(16000 * 121);
  await self.onmessage({ data: { type: 'transcribe', audio, duration: 121, model: 'tiny', language: 'chinese' } });
  assert.equal(loaded.task, 'automatic-speech-recognition');
  assert.equal(loaded.model, 'onnx-community/whisper-tiny');
  assert.equal(loaded.options.device, 'wasm');
  assert.equal(env.backends.onnx.wasm.numThreads, 1);
  assert.equal(batches.length, 2);
  assert.equal(batches[0].audio.length, 16000 * 120);
  assert.equal(batches[1].audio.length, 16000);
  assert.equal(batches[0].audio.buffer, audio.buffer);
  assert.equal(batches[0].options.language, 'chinese');
  const result = messages.find(message => message.type === 'complete');
  assert.ok(result);
  assert.equal(result.duration, 121);
  assert.deepEqual(Array.from(result.chunks[1].timestamp), [120, 121]);
  assert.equal(disposed, true);
  assert.equal(messages.some(message => message.type === 'error'), false);
});

test('公開原公版資料不包含原電腦使用者路徑', () => {
  const metadata = JSON.parse(read('templates/metadata.json'));
  assert.equal(metadata.sourceDirectory, undefined);
  assert.doesNotMatch(JSON.stringify(metadata), /C:\\\\Users\\\\|CAIZONGDAI/);
  const templates = fs.readdirSync(path.join(root, 'templates')).filter(name => name.endsWith('.docx')).sort();
  assert.deepEqual(templates, ['council-report-base.docx', 'establishment.docx', 'minutes.docx', 'notice.docx', 'proposal.docx', 'resolutions.docx', 'signin.docx']);
  for (const name of templates) assert.equal(fs.readFileSync(path.join(root, 'templates', name)).subarray(0, 2).toString(), 'PK', name);
});

test('正式部署包只含核准的公開資產，沒有使用者草稿、管理設定、憑證或本機程式', async () => {
  const cloudBuild = fs.existsSync(path.join(root, 'dist/server/index.js'));
  const output = path.join(root, cloudBuild ? 'dist/client' : 'dist');
  function walk(directory, prefix = '') {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      assert.equal(entry.isSymbolicLink(), false);
      const name = prefix + entry.name;
      return entry.isDirectory() ? walk(path.join(directory, entry.name), name + '/') : [name];
    });
  }
  const expected = [...(cloudBuild ? [] : ['index.html']), 'styles.css', ...publicSourceFiles, 'native-docx.js', 'materials.js', 'materials.css', 'delivery.js', 'cloud-delivery.js', 'personnel-data.js', 'personnel.js', 'personnel-import.js', 'cloud-sources.js', 'form-choices.js', 'workspace-tools.js', 'ai-services.js', 'pdf-fonts.js', 'council-bridge.js', 'workspace-integration.css', 'vendor/pdf-lib.min.js', 'vendor/PDF-LIB-LICENSE.md', 'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/PDFJS-LICENSE.txt', 'vendor/fontkit.umd.min.js', 'vendor/FONTKIT-README.md', 'regulations-data.js', 'ai-polish.js', 'ai-polish-worker.js', 'assets/council-logo.jpg', 'reference-theme.css', 'vendor/jszip.min.js', 'vendor/JSZIP-LICENSE.txt', ...['notice', 'signin', 'establishment', 'proposal', 'resolutions', 'minutes'].map(kind => 'templates/' + kind + '.docx')].sort();
  // Framework-generated chunks are a separate allowlisted namespace. The
  // meeting assets still match the original sources byte for byte.
  const allPublished = walk(output).sort();
  const frameworkFiles = new Set(['.assetsignore', '_headers', 'vinext-client-entry-manifest.json']);
  const published = allPublished.filter(name => !cloudBuild || !name.startsWith('_next/') && !name.startsWith('.vite/') && !frameworkFiles.has(name));
  expected.push('brand/ntut-student-union-banner.png','brand/ntut-student-union-logo.png','templates/council-report-base.docx');
  if(cloudBuild){const {privateArea}=await import('../server/workspace-access.mjs');const safe=expected.filter(name=>privateArea('/'+name)!=='meeting');expected.splice(0,expected.length,...safe);}
  assert.deepEqual(published, expected.sort());
  for (const name of published) assert.ok(fs.readFileSync(path.join(output, name)).equals(fs.readFileSync(path.join(root, name.startsWith('brand/') ? 'report-assets/'+name : name))), 'Rebuild required for ' + name);
  for (const name of published.filter(name => /\.(?:js|css|html)$/.test(name))) {
    const source = fs.readFileSync(path.join(output, name), 'utf8');
    assert.doesNotMatch(source, /CAIZONGDAI|C:\\\\Users\\\\|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|sk-proj-[A-Za-z0-9_-]{12,}|GOCSPX-[A-Za-z0-9_-]{10,}/, name);
  }
  if (cloudBuild) {
    const hosting = JSON.parse(read('dist/.openai/hosting.json'));
    assert.equal(hosting.static, undefined);
    assert.equal(hosting.d1, 'DB');
    const config = JSON.parse(read('dist/server/wrangler.json'));
    assert.equal(config.main, 'index.js');
    assert.ok(fs.existsSync(path.join(root, 'dist/server/ssr/index.js')), 'The deployed SSR loader requires this exact module path');
    assert.equal(config.assets.run_worker_first, true);
    assert.equal(allPublished.some(name=>name.includes('generated-private-assets')),false,'The Worker asset manifest must never enter the browser/CDN bundle');
    assert.equal(config.assets.binding, 'ASSETS');
    assert.ok(fs.existsSync(path.join(root, 'dist/.openai/drizzle/0000_dapper_bloodaxe.sql')));
  }
});
