(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MeetingStamps = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_STAMPS = 9, MAX_UPLOAD = 5 * 1024 * 1024, MAX_PNG_URL = 12 * 1024 * 1024;
  var documents = [
    { id: 'notice', label: '會議通知' }, { id: 'signin', label: '會議簽到' },
    { id: 'establishment', label: '成會單' }, { id: 'proposal', label: '提案單' },
    { id: 'resolutions', label: '決議單' }, { id: 'minutes', label: '會議記錄' }
  ];
  var roles = [
    { id: 'chair', label: '主席／議長簽章' }, { id: 'convener', label: '召集人簽章' },
    { id: 'recorder', label: '記錄人簽章' }, { id: 'proposer', label: '提案人簽章' },
    { id: 'secretary', label: '秘書長簽章' }, { id: 'procedure', label: '程序委員會簽章' },
    { id: 'cosigner1', label: '第 1 位連署人簽章' }, { id: 'cosigner2', label: '第 2 位連署人簽章' }, { id: 'cosigner3', label: '第 3 位連署人簽章' }
  ];
  var compatible = { chair: ['establishment', 'proposal', 'resolutions', 'minutes'], convener: ['establishment'], recorder: ['minutes'], proposer: ['proposal', 'resolutions'], secretary: ['minutes'], procedure: ['establishment', 'proposal', 'resolutions'], cosigner1: ['establishment', 'proposal'], cosigner2: ['establishment', 'proposal'], cosigner3: ['establishment', 'proposal'] };
  var styles = `
    .stamp-editor { font-size: 12px; line-height: 1.7; }
    .stamp-editor * { box-sizing: border-box; }
    .stamp-editor button, .stamp-editor input, .stamp-editor select { font: inherit; }
    .stamp-editor button { cursor: pointer; }
    .stamp-editor button:disabled { cursor: not-allowed; opacity: .5; }
    .stamp-editor [hidden] { display: none !important; }
    .stamp-editor button:focus-visible, .stamp-editor input:focus-visible, .stamp-editor select:focus-visible { outline: 3px solid #69ab9b; outline-offset: 3px; }
    .stamp-editor .stamp-help { color: #728087; margin: 0 0 14px; font-size: 11px; }
    .stamp-editor .stamp-saved { display: flex; flex-wrap: wrap; gap: 9px; margin: 0 0 15px; }
    .stamp-editor .stamp-choice { display: flex; align-items: center; gap: 9px; max-width: 100%; border: 1px solid #dce5df; background: #fff; border-radius: 8px; padding: 8px 12px; color: #325348; text-align: left; }
    .stamp-editor .stamp-choice[aria-pressed=true] { border-color: #528871; background: #eef6f0; box-shadow: 0 0 0 1px #528871; }
    .stamp-editor .stamp-choice img { width: 35px; height: 35px; object-fit: contain; }
    .stamp-editor .stamp-choice span { max-width: 180px; overflow-wrap: anywhere; }
    .stamp-editor .stamp-choice small { display: block; color: #788c80; font-size: 10px; }
    .stamp-editor .stamp-columns { display: grid; grid-template-columns: minmax(0, 1fr) minmax(220px, 1fr); gap: 20px; }
    .stamp-editor .stamp-upload { display: block; border: 1px dashed #a4beaf; border-radius: 9px; background: #f7faf7; padding: 16px; font-size: 12px; color: #486e57; }
    .stamp-editor .stamp-upload strong { display: block; margin-bottom: 5px; }
    .stamp-editor .stamp-upload input { display: block; margin-top: 12px; width: 100%; font-size: 11px; }
    .stamp-editor .stamp-upload small { display: block; color: #7f8f85; font-size: 10px; }
    .stamp-editor fieldset { border: 0; padding: 0; margin: 15px 0 0; min-width: 0; }
    .stamp-editor legend { font-size: 12px; font-weight: 600; color: #3b5a4c; padding: 0; margin-bottom: 9px; }
    .stamp-editor .stamp-check { display: flex; gap: 7px; align-items: center; font-weight: 400; color: #617569; margin: 7px 0; }
    .stamp-editor .stamp-check input { margin: 0; width: 15px; height: 15px; accent-color: #416e54; }
    .stamp-editor .stamp-label { display: grid; gap: 5px; font-size: 11px; color: #62756a; }
    .stamp-editor .stamp-label input:not([type=range]), .stamp-editor .stamp-label select { width: 100%; min-width: 0; padding: 8px 10px; border: 1px solid #dce5df; border-radius: 6px; background: white; color: #294b39; }
    .stamp-editor .stamp-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 12px; }
    .stamp-editor .stamp-range { display: flex; gap: 8px; align-items: center; }
    .stamp-editor .stamp-range input { flex: 1; min-width: 0; width: 100%; accent-color: #416e54; }
    .stamp-editor .stamp-range output { min-width: 47px; text-align: right; font-variant-numeric: tabular-nums; }
    .stamp-editor .stamp-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 9px; margin: 14px 0; }
    .stamp-editor .stamp-button { border: 1px solid #cbdad0; border-radius: 6px; padding: 8px 12px; background: white; color: #3e6c50; }
    .stamp-editor .stamp-primary { background: #356b50; color: white; border-color: #356b50; }
    .stamp-editor .stamp-remove { color: #995c48; }
    .stamp-editor .stamp-stage { min-height: 220px; padding: 18px; border: 1px solid #dfe7e2; border-radius: 9px; overflow: hidden; display: flex; align-items: center; justify-content: center; background-color: #fff; background-image: linear-gradient(45deg,#e9eee9 25%,transparent 25%),linear-gradient(-45deg,#e9eee9 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e9eee9 75%),linear-gradient(-45deg,transparent 75%,#e9eee9 75%); background-size: 20px 20px; background-position: 0 0,0 10px,10px -10px,-10px 0; }
    .stamp-editor .stamp-stage img { display: block; max-width: 90%; max-height: 200px; object-fit: contain; }
    .stamp-editor .stamp-placeholder { color: #809487; text-align: center; background: #ffffffd9; padding: 10px 14px; border-radius: 6px; font-size: 11px; }
    .stamp-editor .stamp-caption { margin: 8px 0 0; color: #839288; font-size: 10px; }
    .stamp-editor .stamp-document-list { display: grid; grid-template-columns: 1fr 1fr; gap: 0 8px; }
    .stamp-editor .stamp-status { color: #51755b; font-size: 11px; margin: 7px 0; min-height: 19px; overflow-wrap: anywhere; }
    .stamp-editor .stamp-status[data-error=true] { color: #a2543d; }
    @media (max-width: 700px) { .stamp-editor .stamp-columns { grid-template-columns: 1fr; } .stamp-editor .stamp-stage { min-height: 190px; } }
  `;

  function uid() { return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'seal-' + Date.now().toString(36) + Math.random().toString(36).slice(2); }
  function clamp(value, min, max, fallback) { var number = Number(value); return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback; }
  function clone(stamp) { return Object.assign({}, stamp, { documents: stamp.documents.slice() }); }

  function pngDimensions(dataUrl) {
    if (typeof dataUrl !== 'string' || dataUrl.length > MAX_PNG_URL || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl)) return null;
    var payload = dataUrl.slice(22);
    if (payload.length < 60 || payload.length % 4) return null;
    // Decode only the PNG header here; the browser verifies the full image before display.
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', bytes = [], bits = 0, buffer = 0;
    for (var i = 0; i < 44; i++) {
      var code = alphabet.indexOf(payload[i]); if (code < 0) break;
      buffer = (buffer << 6) | code; bits += 6;
      if (bits >= 8) { bits -= 8; bytes.push((buffer >> bits) & 255); }
    }
    if (bytes.length < 24 || bytes.slice(0, 8).join(',') !== '137,80,78,71,13,10,26,10' || bytes.slice(12, 16).join(',') !== '73,72,68,82') return null;
    function uint32(index) { return bytes[index] * 16777216 + bytes[index + 1] * 65536 + bytes[index + 2] * 256 + bytes[index + 3]; }
    var width = uint32(16), height = uint32(20);
    return width > 0 && height > 0 && width <= 6000 && height <= 6000 && width * height <= 4000000 ? { width: width, height: height } : null;
  }

  function sanitize(input) {
    var seen = new Set();
    return (Array.isArray(input) ? input : []).filter(function (stamp) { return stamp && pngDimensions(stamp.dataUrl); }).slice(0, MAX_STAMPS).map(function (stamp, index) {
      var id = typeof stamp.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(stamp.id) && !seen.has(stamp.id) ? stamp.id : uid(); seen.add(id);
      return {
        id: id, name: typeof stamp.name === 'string' && stamp.name.trim() ? stamp.name.trim().slice(0, 80) : '印章 ' + (index + 1),
        dataUrl: stamp.dataUrl, role: roles.some(function (role) { return role.id === stamp.role; }) ? stamp.role : 'chair',
        widthMm: clamp(stamp.widthMm, 10, 60, 18), offsetX: clamp(stamp.offsetX, -15, 15, 0), offsetY: clamp(stamp.offsetY, -15, 15, 0),
        rotation: clamp(stamp.rotation, -30, 30, 0), opacity: clamp(stamp.opacity, .3, 1, 1),
        documents: Array.isArray(stamp.documents) ? documents.filter(function (doc) { return stamp.documents.includes(doc.id); }).map(function (doc) { return doc.id; }) : compatible[roles.some(function (role) { return role.id === stamp.role; }) ? stamp.role : 'chair'].slice()
      };
    });
  }

  function processPixels(source, options) {
    options = options || {};
    var width = source.width, height = source.height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 4000000 || !source.data || source.data.length !== width * height * 4) throw new Error('圖片尺寸或像素資料不正確。');
    var data = new Uint8ClampedArray(source.data), threshold = clamp(options.threshold, 180, 254, 225);
    for (var i = 0; i < data.length; i += 4) {
      var red = data[i], green = data[i + 1], blue = data[i + 2];
      var low = Math.min(red, green, blue), high = Math.max(red, green, blue);
      // Affect near-neutral whites; a pale coloured seal keeps its colour and opacity.
      if (options.removeWhite && low >= threshold && high - low <= 24) data[i + 3] = Math.round(data[i + 3] * (255 - low) / (255 - threshold));
      if (options.redInk) {
        var luminance = .2126 * red + .7152 * green + .0722 * blue;
        // Ink density keeps anti-aliased edges smooth while removing an opaque white backdrop.
        data[i + 3] = Math.round(data[i + 3] * (255 - luminance) / 255);
        data[i] = 183; data[i + 1] = 30; data[i + 2] = 37;
      }
    }
    var minX = width, maxX = -1, minY = height, maxY = -1;
    for (var y = 0; y < height; y++) for (var x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    }
    if (maxX < 0) throw new Error('去背後沒有可見印章，請降低去白程度或改用其他圖片。');
    if (!options.crop) return { width: width, height: height, data: data };
    var padding = Math.max(2, Math.round(Math.min(width, height) * .015));
    minX = Math.max(0, minX - padding); maxX = Math.min(width - 1, maxX + padding);
    minY = Math.max(0, minY - padding); maxY = Math.min(height - 1, maxY + padding);
    var resultWidth = maxX - minX + 1, resultHeight = maxY - minY + 1;
    var cropped = new Uint8ClampedArray(resultWidth * resultHeight * 4);
    for (var row = 0; row < resultHeight; row++) cropped.set(data.subarray(((minY + row) * width + minX) * 4, ((minY + row) * width + minX + resultWidth) * 4), row * resultWidth * 4);
    return { width: resultWidth, height: resultHeight, data: cropped };
  }

  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      var image = new Image();
      image.onload = function () { if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 24000000) reject(new Error('圖片過大，請改用 2,400 萬畫素以下圖片。')); else resolve(image); };
      image.onerror = function () { reject(new Error('無法讀取圖片，請使用有效的 PNG、JPEG 或 WebP。')); };
      image.src = url;
    });
  }

  function imagePixels(image) {
    var ratio = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    var canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio)); canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    var context = canvas.getContext('2d', { willReadFrequently: true }); if (!context) throw new Error('瀏覽器不支援圖片處理。');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  }

  function toPNG(pixels) {
    var canvas = document.createElement('canvas'); canvas.width = pixels.width; canvas.height = pixels.height;
    var context = canvas.getContext('2d'); if (!context) throw new Error('瀏覽器不支援圖片處理。');
    var imageData = context.createImageData(pixels.width, pixels.height); imageData.data.set(pixels.data); context.putImageData(imageData, 0, 0);
    var url = canvas.toDataURL('image/png'); if (!pngDimensions(url)) throw new Error('生成的印章過大，請縮小原圖後再試。'); return url;
  }

  function mount(container, options) {
    options = options || {};
    if (!container || !container.appendChild) throw new Error('請提供印章編輯區。');
    if (!document.getElementById('meeting-stamps-styles')) { var style = document.createElement('style'); style.id = 'meeting-stamps-styles'; style.textContent = styles; document.head.appendChild(style); }
    var stamps = sanitize(options.initial), selectedId = stamps[0] ? stamps[0].id : '', source = null, sourceName = '', pending = false, operation = 0, destroyed = false;
    var editor = document.createElement('div'); editor.className = 'stamp-editor';
    editor.innerHTML = `
      <p class="stamp-help">上傳印章或簽名圖片，選擇對應的審核欄位。最多保存 9 枚。</p>
      <div class="stamp-saved" aria-label="已儲存的印章"></div>
      <div class="stamp-columns">
        <div>
          <label class="stamp-upload"><strong>放入印章或簽名圖片</strong><small>PNG／JPEG／WebP，單張最多 5 MB。透明 PNG 可直接使用。</small><input type="file" accept="image/png,image/jpeg,image/webp" aria-label="上傳印章或簽名圖片"></label>
          <fieldset class="stamp-processing"><legend>圖片處理</legend>
            <label class="stamp-check"><input type="checkbox" data-process="crop" checked>自動裁切四周留白</label>
            <label class="stamp-check"><input type="checkbox" data-process="removeWhite" checked>移除白色背景</label>
            <label class="stamp-label">去白門檻（越低移除越多）<span class="stamp-range"><input type="range" min="180" max="254" value="225" data-process="threshold" aria-label="去白門檻"><output>225</output></span></label>
            <label class="stamp-check"><input type="checkbox" data-process="redInk">轉為紅色印泥</label>
          </fieldset>
          <div class="stamp-actions"><button type="button" class="stamp-button stamp-primary" data-action="apply">產生並加入印章</button><button type="button" class="stamp-button" data-action="new">新增另一枚</button></div>
          <p class="stamp-status" role="status" aria-live="polite"></p>
        </div>
        <div>
          <div class="stamp-stage" aria-label="印章圖片預覽"><span class="stamp-placeholder">上傳圖片後會顯示預覽</span><img alt="目前印章預覽" hidden></div>
          <p class="stamp-caption">棋盤格表示透明區域。位置與大小請在六寶預覽中確認；下載 PNG 為原始印章圖。</p>
          <div class="stamp-actions"><button type="button" class="stamp-button" data-action="download">下載透明 PNG</button><button type="button" class="stamp-button stamp-remove" data-action="remove">移除此印章</button></div>
        </div>
      </div>
      <fieldset class="stamp-placement"><legend>文件中的印章位置</legend>
        <div class="stamp-pair"><label class="stamp-label">印章名稱<input data-value="name" maxlength="80" placeholder="例如：主席印章"></label><label class="stamp-label">蓋章欄位<select data-value="role"></select></label></div>
        <div class="stamp-pair"><label class="stamp-label">寬度（毫米）<input type="number" min="10" max="60" step="1" data-value="widthMm"></label><label class="stamp-label">旋轉（度）<input type="number" min="-30" max="30" step="1" data-value="rotation"></label></div>
        <div class="stamp-pair"><label class="stamp-label">左右微調（毫米，正數往右）<input type="number" min="-15" max="15" step="1" data-value="offsetX"></label><label class="stamp-label">上下微調（毫米，正數往下）<input type="number" min="-15" max="15" step="1" data-value="offsetY"></label></div>
        <label class="stamp-label" style="margin-top:12px">不透明度<span class="stamp-range"><input type="range" min="0.3" max="1" step="0.05" data-value="opacity" aria-label="印章不透明度"><output>100%</output></span></label>
        <fieldset><legend>套用文件</legend><div class="stamp-document-list"></div></fieldset>
      </fieldset>`;
    container.replaceChildren(editor);
    var query = function (selector) { return editor.querySelector(selector); }, queryAll = function (selector) { return Array.from(editor.querySelectorAll(selector)); };
    var saved = query('.stamp-saved'), preview = query('.stamp-stage img'), placeholder = query('.stamp-placeholder'), status = query('.stamp-status');
    var uploader = query('input[type=file]'), apply = query('[data-action=apply]'), download = query('[data-action=download]'), remove = query('[data-action=remove]');
    var roleSelect = query('[data-value=role]'), documentList = query('.stamp-document-list');
    roles.filter(function(role){return !/^cosigner/.test(role.id);}).forEach(function (role) { var option = document.createElement('option'); option.value = role.id; option.textContent = role.label; roleSelect.appendChild(option); });
    documents.forEach(function (doc) {
      var label = document.createElement('label'); label.className = 'stamp-check'; var checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.dataset.document = doc.id;
      label.append(checkbox, document.createTextNode(doc.label)); documentList.appendChild(label);
    });

    function current() { return stamps.find(function (stamp) { return stamp.id === selectedId; }); }
    function message(text, error) { status.textContent = text; status.dataset.error = String(!!error); if (error && options.onError) options.onError(text); }
    function emit() { if (options.onChange) options.onChange(stamps.map(clone)); }
    function selectedPreview() {
      var stamp = current();
      if (!pending && stamp) { preview.src = stamp.dataUrl; preview.hidden = false; placeholder.hidden = true; preview.style.opacity = stamp.opacity; preview.style.transform = 'rotate(' + stamp.rotation + 'deg)'; }
      else if (!source) { preview.removeAttribute('src'); preview.hidden = true; placeholder.hidden = false; }
    }
    function drawChoices() {
      saved.replaceChildren();
      stamps.forEach(function (stamp) {
        var button = document.createElement('button'); button.type = 'button'; button.className = 'stamp-choice'; button.dataset.seal = stamp.id; button.setAttribute('aria-pressed', String(stamp.id === selectedId));
        var image = document.createElement('img'); image.src = stamp.dataUrl; image.alt = ''; var caption = document.createElement('span'); caption.textContent = stamp.name;
        var small = document.createElement('small'); small.textContent = roles.find(function (role) { return role.id === stamp.role; }).label; caption.appendChild(small); button.append(image, caption); saved.appendChild(button);
      });
    }
    function controls() {
      var stamp = current();
      query('.stamp-placement').disabled = !stamp || pending;
      query('.stamp-processing').disabled = !source;
      apply.disabled = !source || (!stamp && stamps.length >= MAX_STAMPS);
      apply.textContent = stamp ? '套用圖片處理並更新印章' : '產生並加入印章';
      download.disabled = !stamp || pending; remove.disabled = !stamp || pending;
      query('[data-action=new]').disabled = stamps.length >= MAX_STAMPS && !pending;
      uploader.disabled = !stamp && stamps.length >= MAX_STAMPS;
      queryAll('[data-value]').forEach(function (input) { input.value = stamp ? stamp[input.dataset.value] : input.dataset.value === 'name' ? sourceName : ''; });
      queryAll('[data-document]').forEach(function (input) { input.checked = !!stamp && stamp.documents.includes(input.dataset.document); });
      query('[data-value=opacity] + output').textContent = stamp ? Math.round(stamp.opacity * 100) + '%' : '100%';
      drawChoices(); selectedPreview();
    }
    async function select(id) {
      var token = ++operation; selectedId = id; pending = false; source = null; controls();
      var stamp = current(); if (!stamp) return;
      query('[data-process=removeWhite]').checked = false; query('[data-process=redInk]').checked = false;
      try { var image = await loadImage(stamp.dataUrl); if (destroyed || token !== operation) return; source = imagePixels(image); sourceName = stamp.name; controls(); message('可調整大小、位置與套用文件；圖片處理需按「套用」才會更新。'); }
      catch (error) { if (token === operation) message(error.message, true); }
    }
    function fresh() {
      ++operation; selectedId = ''; source = null; pending = false; sourceName = ''; uploader.value = ''; preview.style.opacity = '1'; preview.style.transform = '';
      query('[data-process=removeWhite]').checked = true; query('[data-process=redInk]').checked = false; controls();
      message(stamps.length >= MAX_STAMPS ? '最多可保存 9 枚，請先選取並移除一枚再新增。' : '選擇一張新的印章或簽名圖片。');
    }
    uploader.addEventListener('change', async function () {
      var file = uploader.files && uploader.files[0]; uploader.value = ''; if (!file) return;
      if (!/^image\/(png|jpeg|webp)$/.test(file.type) || !/\.(png|jpe?g|webp)$/i.test(file.name)) { message('僅接受 PNG、JPEG 或 WebP 圖片，請勿上傳 SVG。', true); return; }
      if (file.size > MAX_UPLOAD) { message('圖片超過 5 MB，請縮小後再上傳。', true); return; }
      var token = ++operation, url = URL.createObjectURL(file); message('正在讀取圖片…');
      try {
        var image = await loadImage(url); if (destroyed || token !== operation) return;
        source = imagePixels(image); sourceName = file.name.replace(/\.[^.]+$/, '').slice(0, 80); pending = true;
        preview.src = toPNG(source); preview.style.opacity = '1'; preview.style.transform = ''; preview.hidden = false; placeholder.hidden = true;
        query('[data-process=removeWhite]').checked = file.type !== 'image/png'; query('[data-process=redInk]').checked = false;
        controls(); message(current() ? '圖片已讀取；按「套用」後替換目前選取的印章。' : '圖片已讀取；確認處理選項後按「產生並加入印章」。');
      } catch (error) { if (token === operation) message(error.message, true); }
      finally { URL.revokeObjectURL(url); }
    });
    query('[data-process=threshold]').addEventListener('input', function (event) { event.target.nextElementSibling.textContent = event.target.value; });
    apply.addEventListener('click', function () {
      if (!source || (!current() && stamps.length >= MAX_STAMPS)) return;
      try {
        var processOptions = {}; queryAll('[data-process]').forEach(function (input) { processOptions[input.dataset.process] = input.type === 'checkbox' ? input.checked : Number(input.value); });
        var dataUrl = toPNG(processPixels(source, processOptions)), stamp = current();
        if (stamp) { stamp.dataUrl = dataUrl; if (pending) stamp.name = sourceName || stamp.name; }
        else { stamp = sanitize([{ id: uid(), name: sourceName || '印章 ' + (stamps.length + 1), dataUrl: dataUrl }])[0]; stamps.push(stamp); selectedId = stamp.id; }
        pending = false; controls(); emit(); message('已產生印章並套用到勾選的文件，可到六寶預覽確認位置。');
      } catch (error) { message(error.message, true); }
    });
    saved.addEventListener('click', function (event) { var button = event.target.closest('[data-seal]'); if (button && saved.contains(button)) select(button.dataset.seal); });
    query('[data-action=new]').addEventListener('click', fresh);
    query('.stamp-placement').addEventListener('input', function (event) {
      var stamp = current(), input = event.target; if (!stamp || pending) return;
      if (input.dataset.value) {
        var key = input.dataset.value;
        if (input.type === 'number' && (input.value === '' || !input.validity.valid)) return;
        stamp[key] = key === 'name' || key === 'role' ? input.value : Number(input.value);
        if (key === 'role') {
          stamp.documents = compatible[stamp.role] ? compatible[stamp.role].slice() : compatible.chair.slice();
          queryAll('[data-document]').forEach(function (checkbox) { checkbox.checked = stamp.documents.includes(checkbox.dataset.document); });
        }
        var normalized = sanitize([stamp])[0]; if (!normalized) return;
        stamps[stamps.indexOf(stamp)] = normalized;
        if (key === 'opacity') input.nextElementSibling.textContent = Math.round(normalized.opacity * 100) + '%';
      } else if (input.dataset.document) stamp.documents = queryAll('[data-document]:checked').map(function (item) { return item.dataset.document; });
      else return;
      drawChoices(); selectedPreview(); emit();
    });
    query('.stamp-placement').addEventListener('change', function () { var stamp = current(); if (stamp && !pending) queryAll('[data-value]').forEach(function (input) { input.value = stamp[input.dataset.value]; }); });
    remove.addEventListener('click', function () {
      var stamp = current(); if (!stamp || pending) return;
      stamps = stamps.filter(function (item) { return item.id !== stamp.id; }); emit();
      if (stamps.length) select(stamps[0].id); else fresh(); message('已移除印章。');
    });
    download.addEventListener('click', function () {
      var stamp = current(); if (!stamp || pending) return;
      var link = document.createElement('a'); link.href = stamp.dataUrl; link.download = (stamp.name || '電子印章').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') + '.png'; link.hidden = true; document.body.appendChild(link); link.click(); link.remove();
    });
    if (selectedId) select(selectedId); else controls();
    return {
      getValue: function () { return stamps.map(clone); },
      setValue: function (value) { stamps = sanitize(value); selectedId = stamps[0] ? stamps[0].id : ''; if (selectedId) select(selectedId); else fresh(); },
      destroy: function () { destroyed = true; ++operation; source = null; editor.remove(); }
    };
  }

  return { mount: mount, sanitize: sanitize, styles: styles, documents: documents, roles: roles, processPixels: processPixels, pngDimensions: pngDimensions };
});
