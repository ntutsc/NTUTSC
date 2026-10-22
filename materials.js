/* Meeting-material files remain in the current browser until the user explicitly
 * chooses a download, cloud archive or message action in the host application. */
(function (global, factory) {
  'use strict';
  const api = factory(global);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else global.MeetingMaterials = api;
})(typeof globalThis === 'object' ? globalThis : this, function (global) {
  'use strict';
  const limits = Object.freeze({ fileBytes: 10 * 1024 * 1024, totalBytes: 25 * 1024 * 1024, count: 100, textPreviewBytes: 1024 * 1024 });
  const purposes = Object.freeze(['討論資料', '主旨', '說明', '附件']);
  const escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  const hasBlob = item => !!(item && item.blob && typeof item.blob.arrayBuffer === 'function' && Number.isFinite(item.blob.size));
  const sizeText = value => value >= 1048576 ? (value / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(value / 1024)) + ' KB';

  function validateBatch(existing, files) {
    const current = Array.isArray(existing) ? existing : [];
    let totalBytes = current.reduce((sum, item) => sum + (Number.isFinite(Number(item && item.size)) && Number(item.size) >= 0 ? Number(item.size) : 0), 0);
    let count = current.length;
    const accepted = [], rejected = [];
    for (const file of Array.from(files || [])) {
      const name = file && typeof file.name === 'string' ? file.name : '未命名檔案';
      const size = file && Number(file.size);
      let message = '';
      if (!file || typeof file.name !== 'string' || !file.name.trim() || !Number.isSafeInteger(size) || size < 0 || typeof file.arrayBuffer !== 'function') message = name + ' 無法讀取，請重新選擇檔案。';
      else if (size > limits.fileBytes) message = name + ' 超過單檔 10 MB。';
      else if (count >= limits.count) message = '附件最多 100 個。';
      else if (totalBytes + size > limits.totalBytes) message = name + ' 加入後將超過合計 25 MB。';
      if (message) rejected.push({ file, message });
      else { accepted.push(file); totalBytes += size; count++; }
    }
    return { accepted, rejected, totalBytes, count };
  }

  function selected(items) {
    return (Array.isArray(items) ? items : []).filter(item => hasBlob(item) && item.selectedForMail !== false);
  }

  function summary(items) {
    const list = Array.isArray(items) ? items : [];
    return {
      count: list.length,
      available: list.filter(hasBlob).length,
      missing: list.filter(item => !hasBlob(item)).length,
      totalBytes: list.reduce((sum, item) => sum + (Number(item.size) || 0), 0),
      selectedCount: selected(list).length,
      selectedBytes: selected(list).reduce((sum, item) => sum + item.blob.size, 0)
    };
  }

  function previewKind(item) {
    const name = String(item && item.name || '').toLowerCase();
    const type = String(item && item.type || '').split(';')[0].trim().toLowerCase();
    if (/\.(?:html?|svg|xml|xhtml|js|mjs)$/i.test(name) || /(?:html|svg|xml|javascript)/.test(type)) return '';
    if (/\.pdf$/.test(name) || type === 'application/pdf') return 'pdf';
    if (/\.(?:png|jpe?g|gif|webp|bmp|avif)$/.test(name) || /^image\/(?:png|jpeg|gif|webp|bmp|avif)$/.test(type)) return 'image';
    if (/\.(?:txt|md|markdown|csv|tsv|json|log)$/.test(name) || type === 'text/plain' || type === 'text/csv' || type === 'application/json') return 'text';
    return '';
  }

  function imageType(header) {
    const ascii = (start, end) => String.fromCharCode(...header.slice(start, end));
    if (header[0] === 0x89 && ascii(1, 4) === 'PNG' && header[4] === 13 && header[5] === 10 && header[6] === 26 && header[7] === 10) return 'image/png';
    if (header[0] === 255 && header[1] === 216 && header[2] === 255) return 'image/jpeg';
    if (['GIF87a', 'GIF89a'].includes(ascii(0, 6))) return 'image/gif';
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
    if (ascii(0, 2) === 'BM') return 'image/bmp';
    if (ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))) return 'image/avif';
    return '';
  }

  async function previewData(item) {
    if (!hasBlob(item)) throw new Error('此附件原檔未保留，請重新加入。');
    const kind = previewKind(item);
    if (!kind) throw new Error('此格式請下載後，使用對應的軟體開啟。');
    if (item.blob.size > limits.fileBytes) throw new Error('附件超過 10 MB，請下載後開啟。');
    if (kind === 'text') {
      if (item.blob.size > limits.textPreviewBytes) throw new Error('文字預覽上限為 1 MB，請下載後開啟。');
      const bytes = await item.blob.arrayBuffer();
      let text;
      try { text = new global.TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch (_) { text = new global.TextDecoder('big5').decode(bytes); }
      return { kind, text };
    }
    const header = new Uint8Array(await item.blob.slice(0, 32).arrayBuffer());
    const type = kind === 'pdf' ? (String.fromCharCode(...header.slice(0, 5)) === '%PDF-' ? 'application/pdf' : '') : imageType(header);
    if (!type) throw new Error('檔案內容與格式不符，無法在網頁預覽；請下載後確認。');
    return { kind, blob: new global.Blob([item.blob], { type }) };
  }

  async function preview(item) {
    const data = await previewData(item);
    const doc = global.document;
    if (!doc || !doc.body) throw new Error('目前環境無法顯示預覽。');
    const previousFocus = doc.activeElement;
    const dialog = doc.createElement('dialog'); dialog.className = 'materials-preview'; dialog.setAttribute('aria-label', '附件預覽：' + item.name);
    const heading = doc.createElement('div'); heading.className = 'dialog-heading';
    const title = doc.createElement('h2'); title.textContent = item.name;
    const close = doc.createElement('button'); close.type = 'button'; close.className = 'icon-button'; close.setAttribute('aria-label', '關閉附件預覽'); close.textContent = '×';
    heading.append(title, close); dialog.append(heading);
    const hint = doc.createElement('p'); hint.className = 'materials-preview-hint';
    hint.textContent = item.purpose + ' · ' + sizeText(item.blob.size) + (data.kind === 'pdf' ? '；若瀏覽器無法顯示 PDF，請下載後開啟。' : ''); dialog.append(hint);
    let url = '';
    if (data.kind === 'text') {
      const content = doc.createElement('pre'); content.className = 'materials-text-preview'; content.textContent = data.text; dialog.append(content);
    } else {
      url = global.URL.createObjectURL(data.blob);
      if (data.kind === 'image') {
        const image = doc.createElement('img'); image.className = 'materials-image-preview'; image.alt = item.name; image.src = url;
        image.addEventListener('error', () => { hint.textContent = '瀏覽器無法預覽這張圖片，請下載後開啟。'; }); dialog.append(image);
      } else {
        const frame = doc.createElement('iframe'); frame.className = 'materials-pdf-preview'; frame.title = item.name; frame.setAttribute('sandbox', ''); frame.setAttribute('referrerpolicy', 'no-referrer'); frame.src = url; dialog.append(frame);
      }
    }
    let disposed = false;
    const dispose = () => { if (disposed) return; disposed = true; if (url) global.URL.revokeObjectURL(url); dialog.remove(); global.removeEventListener('pagehide', dispose); if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus(); };
    close.addEventListener('click', () => { if (typeof dialog.close === 'function') dialog.close(); dispose(); });
    dialog.addEventListener('close', dispose);
    dialog.addEventListener('cancel', dispose);
    global.addEventListener('pagehide', dispose, { once: true });
    doc.body.append(dialog);
    try { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); }
    catch (error) { dispose(); throw new Error('附件預覽無法開啟，請下載後查看。'); }
    close.focus(); return { close: dispose };
  }

  function archiveName(name) {
    let result = String(name || '附件').replace(/[<>:"/\\|?*\u0000-\u001F\u007F]/g, '_').replace(/^\.+/, '').replace(/[. ]+$/, '').trim();
    if (!result) result = '附件';
    if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(result)) result = '_' + result;
    return Array.from(result).slice(0, 180).join('');
  }

  function uniqueName(name, used) {
    const safe = archiveName(name);
    const dot = safe.lastIndexOf('.');
    const base = dot > 0 ? safe.slice(0, dot) : safe, extension = dot > 0 ? safe.slice(dot) : '';
    let candidate = safe, count = 2;
    while (used.has(candidate.toLowerCase())) candidate = base + ' (' + count++ + ')' + extension;
    used.add(candidate.toLowerCase()); return candidate;
  }

  async function createZip(items, options = {}) {
    const list = Array.isArray(items) ? items : [];
    if (!list.length) throw new Error('請先加入或勾選要下載的會議附件。');
    if (list.length > limits.count || list.some(item => !hasBlob(item) || item.blob.size > limits.fileBytes) || list.reduce((sum, item) => sum + item.blob.size, 0) > limits.totalBytes) throw new Error('附件原檔不完整或超過大小限制，請確認後再下載。');
    const Zip = options.JSZip || global.JSZip;
    if (!Zip) throw new Error('附件壓縮工具尚未載入，請重新整理頁面。');
    const zip = new Zip(), used = new Set();
    const includeManifest = options.manifest !== false;
    const manifestName = includeManifest ? uniqueName('附件清單.txt', used) : '';
    const manifest = ['會議附件清單', '檔案數：' + list.length, ''];
    for (const item of list) {
      const name = uniqueName(item.name, used);
      zip.file(name, new Uint8Array(await item.blob.arrayBuffer()), { binary: true, date: new Date('2026-01-01T00:00:00Z') });
      manifest.push(name + '｜用途：' + (purposes.includes(item.purpose) ? item.purpose : '附件') + '｜' + sizeText(item.blob.size));
    }
    if (includeManifest) zip.file(manifestName, '\uFEFF' + manifest.join('\r\n'), { date: new Date('2026-01-01T00:00:00Z') });
    return zip.generateAsync({ type: 'blob', mimeType: 'application/zip', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  }

  function renderList(items) {
    if (!Array.isArray(items) || !items.length) return '<div class="materials-empty">尚無會議附件，可將議案、簡報或參考資料拖曳到上方加入。</div>';
    return items.map(item => {
      const id = escape(item.id), name = escape(item.name), available = hasBlob(item), kind = previewKind(item);
      const purpose = purposes.includes(item.purpose) ? item.purpose : '附件';
      const applyText = /\.(txt|md)$/i.test(item.name) && purpose !== '附件';
      return '<div class="attachment-item materials-item"><label class="materials-select"><input type="checkbox" data-material-select="' + id + '"' + (item.selectedForMail !== false ? ' checked' : '') + ' aria-label="將 ' + name + ' 納入寄送附件"><span>寄送</span></label>' +
        '<span class="file-mark" aria-hidden="true">' + escape(String(item.name).split('.').pop().toUpperCase().slice(0, 5)) + '</span><div class="attachment-details"><strong>' + name + '</strong><small>' + sizeText(Number(item.size) || 0) + ' · ' + (available ? '原檔已保留' : '原檔遺失，請重新加入') + '</small><label class="materials-purpose-label">用途<select data-material-purpose="' + id + '" aria-label="' + name + ' 的資料用途">' + purposes.map(value => '<option' + (value === purpose ? ' selected' : '') + '>' + value + '</option>').join('') + '</select></label></div>' +
        '<div class="materials-actions">' + (kind && available ? '<button type="button" class="text-button" data-preview-file="' + id + '">預覽</button>' : '') + (applyText ? '<button type="button" class="text-button" data-apply-file="' + id + '"' + (!available ? ' disabled' : '') + '>帶入文字</button>' : '') + '<button type="button" class="text-button" data-download-file="' + id + '"' + (!available ? ' disabled' : '') + '>下載</button><button type="button" class="icon-button" data-remove-file="' + id + '" aria-label="移除 ' + name + '">×</button></div></div>';
    }).join('');
  }

  return Object.freeze({ limits, purposes, validateBatch, hasBlob, selected, selection: selected, summary, previewKind, previewData, preview, archiveName, createZip, downloadZip: createZip, renderList, sizeText });
});
