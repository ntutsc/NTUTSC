(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MeetingPersonnelImport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SECTIONS = new Set(['會本部', '學生行政執行會', '學生議會', '學生評議會']);
  const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

  function clean(value) {
    return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
  }

  function schemaOf(row) {
    const v = Array.isArray(row) ? row.map(clean) : [];
    if (v[0] === '職稱' && v[2] === '班級' && v[3] === '學號' && v[4] === '姓名' && v[6] === '電子信箱') return 'officers';
    if (v[0] === '班級' && v[1] === '學號' && v[2] === '姓名' && v[3] === '電子信箱') return 'new-students';
    return '';
  }

  /**
   * Read an explicitly supported sheet matrix. Call once per worksheet using
   * XLSX.utils.sheet_to_json(sheet, {header: 1, defval: '', raw: false}).
   * No contact data is uploaded, persisted, or logged by this module.
   */
  function parseRows(rows) {
    if (!Array.isArray(rows) || rows.some(row => !Array.isArray(row))) {
      throw new Error('人事名冊必須是工作表列資料。');
    }
    if (rows.length > 10000) throw new Error('人事名冊超過 10,000 列，請先保留需要匯入的名單。');
    let headerIndex = -1;
    let schema = '';
    for (let i = 0; i < Math.min(rows.length, 10); i += 1) {
      const candidate = schemaOf(rows[i]);
      if (candidate) {
        headerIndex = i;
        schema = candidate;
        break;
      }
    }
    if (!schema) {
      throw new Error('無法辨識人事名冊欄位。請使用含「職稱、班級、學號、姓名、電子信箱」的幹部們表，或含「班級、學號、姓名、電子信箱」的新生表。');
    }

    let section = '';
    let department = '';
    const warnings = [];
    const records = [];
    for (let i = headerIndex + 1; i < rows.length; i += 1) {
      if (schemaOf(rows[i])) continue;
      const v = rows[i].map(clean);
      let name, role, unit, className, studentId, email;
      if (schema === 'officers') {
        const a = v[0] || '';
        const b = v[1] || '';
        className = v[2] || '';
        studentId = v[3] || '';
        name = v[4] || '';
        email = v[6] || '';
        if (SECTIONS.has(a) && !name) {
          section = a;
          department = '';
          continue;
        }
        if (a && b && a !== b) department = a;
        else if (a && !b) department = '';
        if (!name) continue;
        role = [department, b || a].filter(Boolean).join(' ');
        unit = [section, department].filter(Boolean).join('／');
      } else {
        className = v[0] || '';
        studentId = v[1] || '';
        name = v[2] || '';
        email = v[3] || '';
        if (!name) continue;
        unit = '新生';
        role = '';
      }
      if (email && !EMAIL.test(email)) {
        warnings.push(`第 ${i + 1} 列的電子信箱格式無法辨識，已留空，請手動補上。`);
        email = '';
      }
      records.push({ name, role, unit, className, studentId, email, row: i + 1 });
    }

    const groups = new Map();
    for (const record of records) {
      const key = record.studentId ? `id:${record.studentId}` : `name:${record.name}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(record);
    }
    const entries = [];
    for (const positions of groups.values()) {
      const first = positions[0];
      const names = [...new Set(positions.map(p => p.name))];
      if (names.length > 1) {
        throw new Error(`第 ${positions.map(p => p.row).join('、')} 列使用同一學號但姓名不同，請先修正名冊。`);
      }
      const entry = { name: first.name };
      entry.role = [...new Set(positions.map(p => p.role).filter(Boolean))].join('、');
      entry.unit = [...new Set(positions.map(p => p.unit).filter(Boolean))].join('、');
      entry.studentId = first.studentId;
      for (const field of ['className', 'email']) {
        const values = [...new Set(positions.map(p => p[field]).filter(Boolean))];
        entry[field] = values.length === 1 ? values[0] : '';
        if (values.length > 1) {
          const label = field === 'email' ? '電子信箱' : '班級';
          warnings.push(`第 ${positions.map(p => p.row).join('、')} 列同一人的${label}不同，已留空，請手動確認。`);
        }
      }
      entries.push(entry);
    }
    return { entries, warnings };
  }

  return Object.freeze({ parseRows });
});
