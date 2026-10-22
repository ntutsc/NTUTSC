/* Read-only, browser-side imports. Source links and meeting contents are never
 * sent to a proxy, and source data is parsed rather than executed. */
(function (root, factory) {
  'use strict';
  const common = typeof module === 'object' && module.exports;
  const api = factory(root, common ? require('./personnel.js') : null, common ? require('./personnel-import.js') : null);
  if (common) module.exports = api;
  else root.MeetingCloudSources = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, defaultPersonnel, defaultImporter) {
  'use strict';
  const MAX_BYTES = 5 * 1024 * 1024;
  const MAX_ENTRIES = 2000;
  const TIMEOUT_MS = 15000;
  const text = value => value == null ? '' : String(value).trim();
  const header = value => text(value).replace(/^\uFEFF/, '').normalize('NFKC').toLowerCase().replace(/[\s_\-]/g, '');
  const emailPattern = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
  const personFields = {
    id: ['id', 'directoryId'], name: ['name', '姓名', '名字'], role: ['role', '職稱', '職務', '職位'],
    unit: ['unit', '單位', '部門', '任職單位', '系所'], className: ['className', '班級', '系級'],
    studentId: ['studentId', '學號'], email: ['email', '電子郵件', '電子信箱', '信箱', 'e-mail']
  };
  const numberFields = {
    reference: ['reference', '會議字號', '會議編號', '字號'], meetingName: ['meetingName', '會議名稱', '會議'],
    issueNumber: ['issueNumber', '完整發文字號', '發文字號'], status: ['status', '狀態'], date: ['date', '日期', '會議日期']
  };

  function privateHost(hostname) {
    const host = hostname.toLowerCase().replace(/\.$/, '');
    if (!host || !host.includes('.') && !host.includes(':')) return true;
    if (host === 'localhost' || /\.(?:localhost|local|internal|lan|home)$/.test(host)) return true;
    if (host.startsWith('[')) {
      const ipv6 = host.slice(1, -1);
      // Only global-unicast IPv6 addresses are accepted. This also excludes
      // loopback, link-local, unique-local and IPv4-mapped local addresses.
      return !/^[23][0-9a-f]{3}:/.test(ipv6) || /^2001:db8(?::|$)/.test(ipv6);
    }
    if (/^\d+(?:\.\d+){3}$/.test(host)) {
      const [a, b, c] = host.split('.').map(Number);
      return a === 0 || a === 10 || a === 127 || a >= 224 ||
        a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 ||
        a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 168 || b === 0 || b === 2) ||
        a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) || a === 203 && b === 0 && c === 113;
    }
    return false;
  }

  function normalizeURL(input) {
    const value = text(input);
    if (!value) throw new Error('請先貼上人事資料或會議字號的雲端連結。');
    if (value.length > 2000) throw new Error('雲端連結最多 2,000 個字元，請使用較短的直接資料連結。');
    if (/[\u0000-\u0020\u007f]/.test(value)) throw new Error('雲端連結含有空白或控制字元，請重新複製完整網址。');
    let url;
    try { url = new URL(value); } catch (_) { throw new Error('雲端連結不是有效網址，請貼上完整的 HTTPS 連結。'); }
    if (url.protocol !== 'https:') throw new Error('雲端資料僅支援 HTTPS 連結。');
    if (url.username || url.password) throw new Error('請勿在雲端連結中放入帳號或密碼。');
    if (privateHost(url.hostname)) throw new Error('雲端連結不可指向本機、內網或私人 IP 位址。');
    if (url.hostname === 'drive.google.com' || /^(?:www\.)?google\.com$/.test(url.hostname) && url.pathname.startsWith('/drive')) {
      throw new Error('Google Drive 一般檔案或資料夾分享連結無法直接同步。請改用 Google 試算表連結、發布的 CSV，或可直接讀取的 HTTPS CSV／JSON／XLSX 連結。');
    }
    if (url.hostname === 'docs.google.com') {
      const published = url.pathname.match(/^\/spreadsheets\/d\/e\/([A-Za-z0-9_-]+)(?:\/|$)/);
      const sheet = url.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]+)(?:\/|$)/);
      if (!published && !sheet) throw new Error('此 Google 文件連結不是試算表。請改用 Google 試算表或可直接讀取的 CSV／JSON／XLSX 連結。');
      const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
      const gid = url.searchParams.get('gid') || fragment.get('gid') || '0';
      if (!/^\d+$/.test(gid)) throw new Error('試算表分頁 gid 必須是數字，請重新複製分頁連結。');
      const format = !published && (url.searchParams.get('format') || '').toLowerCase() === 'xlsx' ? 'xlsx' : 'csv';
      url = new URL('https://docs.google.com/spreadsheets/d/' + (published ? 'e/' + published[1] + '/pub' : sheet[1] + '/export'));
      if (published) { url.searchParams.set('output', 'csv'); url.searchParams.set('single', 'true'); }
      else url.searchParams.set('format', format);
      if (format === 'csv') url.searchParams.set('gid', gid);
      return { url: url.href, format };
    }
    url.hash = '';
    const path = url.pathname.toLowerCase();
    const format = /\.xlsx$/.test(path) ? 'xlsx' : /\.json$/.test(path) ? 'json' : /\.(?:csv|tsv)$/.test(path) || /^(?:csv)$/i.test(url.searchParams.get('format') || url.searchParams.get('output') || '') ? 'csv' : 'auto';
    return { url: url.href, format };
  }

  function parseCSV(source) {
    const value = source.replace(/^\uFEFF/, '');
    const firstLine = value.split(/[\r\n]/, 1)[0];
    const delimiter = firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
    const rows = [], row = [];
    let cell = '', quoted = false, afterQuote = false;
    const pushCell = () => { row.push(cell); cell = ''; afterQuote = false; };
    const pushRow = () => {
      pushCell(); rows.push(row.splice(0));
      if (rows.length > 10000) throw new Error('雲端資料超過 10,000 列，請保留需要同步的工作表。');
    };
    for (let i = 0; i < value.length; i += 1) {
      const character = value[i];
      if (quoted) {
        if (character === '"') {
          if (value[i + 1] === '"') { cell += '"'; i += 1; }
          else { quoted = false; afterQuote = true; }
        } else cell += character;
      } else if (character === delimiter) pushCell();
      else if (character === '\r' || character === '\n') {
        if (character === '\r' && value[i + 1] === '\n') i += 1;
        pushRow();
      } else if (character === '"' && !cell && !afterQuote) quoted = true;
      else if (afterQuote && /\s/.test(character)) continue;
      else {
        if (afterQuote || character === '"') throw new Error('CSV 的引號格式不完整，請重新匯出檔案。');
        cell += character;
      }
    }
    if (quoted) throw new Error('CSV 的引號沒有結束，請重新匯出檔案。');
    if (cell || row.length || afterQuote) pushRow();
    return rows;
  }

  function mapRecord(record, fields) {
    const normalized = new Map(Object.keys(record).map(key => [header(key), record[key]]));
    const output = {};
    for (const [key, aliases] of Object.entries(fields)) {
      output[key] = '';
      for (const alias of aliases) {
        if (normalized.has(header(alias)) && text(normalized.get(header(alias)))) { output[key] = text(normalized.get(header(alias))); break; }
      }
    }
    return output;
  }

  function recordsFromRows(rows, fields, required, label) {
    if (!Array.isArray(rows) || rows.some(row => !Array.isArray(row))) throw new Error('雲端工作表不是有效的表格資料。');
    let index = -1;
    for (let i = 0; i < Math.min(rows.length, 10); i += 1) {
      if (rows[i].some(cell => fields[required].some(alias => header(alias) === header(cell)))) { index = i; break; }
    }
    if (index < 0) throw new Error('找不到' + label + '表頭，請確認第一列包含「' + fields[required][1] + '」。');
    const headings = rows[index].map(text);
    const recognized = headings.filter(heading => Object.values(fields).flat().some(alias => header(alias) === header(heading)));
    const seen = new Set();
    for (const heading of recognized) {
      const key = header(heading);
      if (seen.has(key)) throw new Error('雲端資料的「' + heading + '」表頭重複，請先修正。');
      seen.add(key);
    }
    return rows.slice(index + 1).filter(row => row.some(cell => text(cell))).map(row => {
      const record = {};
      headings.forEach((heading, column) => { if (heading) record[heading] = row[column]; });
      return record;
    });
  }

  function rawRecords(input) {
    if (Array.isArray(input)) return input;
    if (input && typeof input === 'object' && Array.isArray(input.entries)) return input.entries;
    throw new Error('JSON 須為資料陣列，或包含 entries 陣列的物件。');
  }

  function normalizePeople(records, personnel, warnings) {
    if (!personnel || typeof personnel.normalizeDirectory !== 'function') throw new Error('人事資料模組尚未載入，請重新整理後再試。');
    if (records.length > MAX_ENTRIES) throw new Error('人事資料最多 2,000 筆，請縮小雲端名冊。');
    const minimal = records.map((record, index) => {
      if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('第 ' + (index + 1) + ' 筆人事資料不是有效物件。');
      const person = mapRecord(record, personFields);
      if (person.email && !emailPattern.test(person.email)) {
        person.email = '';
        warnings.push('第 ' + (index + 1) + ' 筆電子信箱格式無效，已留空，請確認雲端原始資料。');
      }
      return person;
    });
    if (!minimal.length) throw new Error('雲端名冊沒有可同步的人員，原名冊未變更。');
    return personnel.normalizeDirectory(minimal).map(person => {
      // Repeated rows may describe concurrent positions. Keep the output's
      // seven-field contract while retaining each supplied title and unit.
      const positions = Array.isArray(person.positions) ? person.positions : [];
      const join = key => [...new Set([person[key], ...positions.map(position => position[key])].filter(Boolean))].join('、');
      return { id: person.id, name: person.name, role: join('role'), unit: join('unit'), className: person.className, studentId: person.studentId, email: person.email };
    });
  }

  function normalizeNumbers(records) {
    if (records.length > MAX_ENTRIES) throw new Error('會議字號最多 2,000 筆，請縮小雲端清單。');
    if (!records.length) throw new Error('雲端清單沒有可同步的會議字號，原清單未變更。');
    const seen = new Set();
    return records.map((record, index) => {
      if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('第 ' + (index + 1) + ' 筆會議字號不是有效物件。');
      const item = mapRecord(record, numberFields);
      if (!item.reference) throw new Error('第 ' + (index + 1) + ' 筆缺少會議字號，請先補齊雲端資料。');
      for (const value of Object.values(item)) if (value.length > 500) throw new Error('第 ' + (index + 1) + ' 筆會議字號欄位過長，請檢查原始資料。');
      const key = item.reference.normalize('NFKC').toLocaleLowerCase('zh-TW');
      if (seen.has(key)) throw new Error('會議字號重複，請先修正雲端清單。');
      seen.add(key);
      return item;
    });
  }

  async function readBytes(response) {
    const length = Number(response.headers && response.headers.get('content-length'));
    if (length > MAX_BYTES) {
      if (response.body && typeof response.body.cancel === 'function') Promise.resolve(response.body.cancel()).catch(() => {});
      throw new Error('雲端資料超過 5 MB，請縮小檔案或另建專用工作表。');
    }
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          const bytes = next.value instanceof Uint8Array ? next.value : new Uint8Array(next.value);
          total += bytes.byteLength;
          if (total > MAX_BYTES) {
            Promise.resolve(reader.cancel()).catch(() => {});
            throw new Error('雲端資料超過 5 MB，請縮小檔案或另建專用工作表。');
          }
          chunks.push(bytes);
        }
      } finally { if (typeof reader.releaseLock === 'function') reader.releaseLock(); }
      const all = new Uint8Array(total);
      let position = 0;
      chunks.forEach(chunk => { all.set(chunk, position); position += chunk.byteLength; });
      return all;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_BYTES) throw new Error('雲端資料超過 5 MB，請縮小檔案或另建專用工作表。');
    return bytes;
  }

  async function load(input, options) {
    const settings = options || {};
    if (!['personnel', 'numbers'].includes(settings.kind)) throw new Error('請指定同步人事資料或會議字號。');
    const source = normalizeURL(input);
    const request = settings.fetch || root.fetch;
    if (typeof request !== 'function') throw new Error('此瀏覽器無法讀取雲端資料，請使用新版瀏覽器。');
    const controller = new AbortController();
    let timer, abortListener;
    let timedOut = false;
    const interruption = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true; controller.abort(); reject(new Error('雲端讀取超過 15 秒，請稍後重試或檢查連結權限。'));
      }, TIMEOUT_MS);
      if (settings.signal) {
        abortListener = () => { controller.abort(); reject(new Error('雲端同步已取消，原資料未變更。')); };
        if (settings.signal.aborted) abortListener();
        else settings.signal.addEventListener('abort', abortListener, { once: true });
      }
    });
    const task = async () => {
      if (controller.signal.aborted) throw new Error('雲端同步已取消，原資料未變更。');
      const fetchSource = async address => {
        if (controller.signal.aborted) throw new Error('雲端同步已取消，原資料未變更。');
        let response;
        try {
          response = await request(address, { method: 'GET', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal, headers: { Accept: 'text/csv, application/json, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, text/plain;q=0.9' } });
        } catch (error) {
          if (controller.signal.aborted) throw error;
          throw new Error('無法直接讀取雲端資料。請確認連結允許公開讀取及跨來源存取；Google 試算表可使用「發布到網路」的 CSV 連結。');
        }
        if (response.url) normalizeURL(response.url);
        return response;
      };
      let response = await fetchSource(source.url);
      let effectiveFormat = source.format;
      const sourceURL = new URL(source.url);
      const sheet = sourceURL.hostname === 'docs.google.com' && sourceURL.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]+)\/export$/);
      if (response.status === 400 && source.format === 'csv' && sheet) {
        // Public Office files opened in Sheets may not support CSV export.
        // Retry only this specific export failure, within the same deadline,
        // with the original XLSX format; authorization failures are not retried.
        if (response.body && typeof response.body.cancel === 'function') {
          try { await response.body.cancel(); } catch (_) { /* disposal must not hide the final export response */ }
        }
        const workbookURL = 'https://docs.google.com/spreadsheets/d/' + sheet[1] + '/export?format=xlsx';
        response = await fetchSource(workbookURL);
        effectiveFormat = 'xlsx';
      }
      if (!response.ok) {
        const help = response.status === 401 || response.status === 403 ? 'Google Drive 中的 Excel 可另存為 Google 試算表並發布 CSV；私人來源需要額外授權，目前不會使用登入帳號讀取。' : '';
        throw new Error('雲端資料讀取失敗（HTTP ' + response.status + '）。請確認連結及公開讀取權限。' + help);
      }
      const type = text(response.headers && response.headers.get('content-type')).toLowerCase();
      const bytes = await readBytes(response);
      if (!bytes.length) throw new Error('雲端檔案是空的，原資料未變更。');
      const preview = new TextDecoder('utf-8').decode(bytes.subarray(0, 1024)).replace(/^\uFEFF/, '').trimStart();
      if (type.includes('text/html') || /^<(?:!doctype\s+html|html|head|body|script|\?xml)/i.test(preview)) {
        throw new Error('連結回傳網頁或登入頁，無法作為資料來源。請使用可公開讀取的 Google 試算表 CSV，或 HTTPS CSV／JSON／XLSX 直接連結。');
      }
      let records;
      const warnings = [];
      const personnel = settings.personnel || defaultPersonnel || root.MeetingPersonnel;
      const importer = settings.personnelImport || defaultImporter || root.MeetingPersonnelImport;
      const isWorkbook = effectiveFormat === 'xlsx' || type.includes('spreadsheetml') || bytes[0] === 0x50 && bytes[1] === 0x4b;
      if (isWorkbook) {
        if (typeof settings.parseWorkbook !== 'function') throw new Error('XLSX 讀取模組尚未載入，請重新整理或改用 CSV 連結。');
        const matrices = await settings.parseWorkbook(bytes);
        if (!Array.isArray(matrices) || !matrices.length) throw new Error('XLSX 沒有可讀取的工作表。');
        records = [];
        let recognized = 0;
        for (const rows of matrices) {
          if (!Array.isArray(rows) || !rows.some(row => Array.isArray(row) && row.some(cell => text(cell)))) continue;
          try {
            const parsed = rowsToRecords(rows, settings.kind, importer);
            records.push(...parsed.entries); warnings.push(...parsed.warnings); recognized += 1;
          } catch (error) {
            if (!/找不到.*表頭|無法辨識人事名冊欄位/.test(error.message)) throw error;
            warnings.push('已略過不含' + (settings.kind === 'personnel' ? '姓名' : '會議字號') + '表頭的工作表。');
          }
        }
        if (!recognized) throw new Error('XLSX 找不到' + (settings.kind === 'personnel' ? '姓名' : '會議字號') + '表頭，請確認資料分頁。');
      } else {
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
        const isJSON = source.format === 'json' || type.includes('json') || /^[\[{]/.test(decoded.trimStart());
        if (isJSON) {
          let parsed;
          try { parsed = JSON.parse(decoded); } catch (_) { throw new Error('雲端 JSON 格式有誤，請確認內容是有效的資料陣列。'); }
          records = rawRecords(parsed);
        } else {
          const parsed = rowsToRecords(parseCSV(decoded), settings.kind, importer);
          records = parsed.entries; warnings.push(...parsed.warnings);
        }
      }
      return { entries: settings.kind === 'personnel' ? normalizePeople(records, personnel, warnings) : normalizeNumbers(records), warnings };
    };
    try { return await Promise.race([task(), interruption]); }
    catch (error) {
      if (timedOut) throw new Error('雲端讀取超過 15 秒，請稍後重試或檢查連結權限。');
      if (settings.signal && settings.signal.aborted) throw new Error('雲端同步已取消，原資料未變更。');
      if (error && error.name === 'TypeError' && /encoded data|encoding/i.test(error.message)) throw new Error('雲端文字檔請使用 UTF-8 編碼，或改用 XLSX 連結。');
      throw error;
    } finally {
      clearTimeout(timer);
      if (settings.signal && abortListener) settings.signal.removeEventListener('abort', abortListener);
    }
  }

  function rowsToRecords(rows, kind, importer) {
    if (kind === 'personnel' && importer && typeof importer.parseRows === 'function') {
      const special = rows.slice(0, 10).some(row => Array.isArray(row) && (
        text(row[0]) === '職稱' && text(row[2]) === '班級' && text(row[3]) === '學號' && text(row[4]) === '姓名' && text(row[6]) === '電子信箱' ||
        text(row[0]) === '班級' && text(row[1]) === '學號' && text(row[2]) === '姓名' && text(row[3]) === '電子信箱'
      ));
      if (special) return importer.parseRows(rows);
    }
    return { entries: recordsFromRows(rows, kind === 'personnel' ? personFields : numberFields, kind === 'personnel' ? 'name' : 'reference', kind === 'personnel' ? '姓名' : '會議字號'), warnings: [] };
  }

  return Object.freeze({ normalizeURL, load });
});
