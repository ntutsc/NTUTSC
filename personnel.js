/* The public directory contains approved names, roles, classes and student IDs.
 * Imported contact data stay in the browser; this module never uses a network. */
(function (global, factory) {
  'use strict';
  const api = factory(global);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else global.MeetingPersonnel = api;
})(typeof globalThis === 'object' ? globalThis : this, function (global) {
  'use strict';
  const MAX_PEOPLE = 2000;
  const categories = Object.freeze({ present: '出席', observer: '列席', copy: '副本', present_copy: '出席及副本', custom: '自訂' });
  const escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  const text = value => value == null ? '' : String(value).trim();
  const folded = value => text(value).normalize('NFKC').toLocaleLowerCase('zh-TW').replace(/\s+/g, ' ');
  const safeId = value => /^[a-z0-9][a-z0-9_.:-]{0,159}$/i.test(text(value));
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  let mountNumber = 0;

  function field(record, keys) {
    for (const key of keys) if (own(record, key) && text(record[key])) return text(record[key]);
    return '';
  }

  function identityKey(record) {
    if (record.studentId) return 'student:' + folded(record.studentId);
    if (record.email) return 'email:' + folded(record.email);
    return 'name:' + folded(record.name) + '\0unit:' + folded(record.unit);
  }

  function generatedId(key) {
    // Two independent hashes keep IDs stable without placing contact details in
    // DOM attributes. Identity comparisons still use the full source keys.
    let first = 2166136261, second = 5381;
    for (const character of key) {
      const code = character.codePointAt(0);
      first = Math.imul(first ^ code, 16777619) >>> 0;
      second = (Math.imul(second, 33) ^ code) >>> 0;
    }
    return 'person-' + first.toString(36) + '-' + second.toString(36);
  }

  function sourceRecords(input) {
    if (Array.isArray(input)) return input;
    if (input && typeof input === 'object') {
      for (const key of ['entries', 'personnel', 'members', 'records', 'participants', '名冊']) {
        if (Array.isArray(input[key])) return input[key];
      }
    }
    throw new Error('人事資料須為人員陣列，或包含 entries 陣列的 JSON。');
  }

  function positionsOf(record) {
    const values = Array.isArray(record.positions) ? record.positions : [];
    const positions = values.filter(item => item && typeof item === 'object').map(item => ({ role: text(item.role), unit: text(item.unit) })).filter(item => item.role || item.unit);
    if (record.role || record.unit) positions.unshift({ role: record.role, unit: record.unit });
    const seen = new Set();
    return positions.filter(item => {
      const key = folded(item.role) + '\0' + folded(item.unit);
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
  }

  function normalizeRecord(record, row) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('第 ' + row + ' 筆人事資料不是有效的人員資料。');
    const name = field(record, ['name', '姓名', '名字']);
    if (!name) throw new Error('第 ' + row + ' 筆人事資料缺少姓名。');
    const rawId = field(record, ['id', 'directoryId']);
    if (rawId && !safeId(rawId)) throw new Error('第 ' + row + ' 筆人事資料的識別碼無效。');
    const person = {
      name,
      role: field(record, ['role', '職稱', '職務', '職位']),
      unit: field(record, ['unit', '單位', '部門', '任職單位', '系所']),
      className: field(record, ['className', '班級', '系級']),
      studentId: field(record, ['studentId', '學號']),
      email: field(record, ['email', 'Email', '電子郵件', '電子信箱', '信箱', 'E-mail', 'e-mail']).replace(/[\r\n]/g, '')
    };
    for (const [key, value] of Object.entries(person)) {
      if (value.length > (key === 'email' ? 320 : 500)) throw new Error('第 ' + row + ' 筆的 ' + ({ name: '姓名', role: '職稱', unit: '單位', className: '班級', studentId: '學號', email: '電子郵件' })[key] + ' 過長，請檢查原始資料。');
    }
    person.id = rawId || generatedId(identityKey(person));
    const positions = positionsOf({ ...person, positions: record.positions });
    if (positions.length > 1) person.positions = positions;
    return person;
  }

  function combine(first, second) {
    const person = { ...first };
    for (const key of ['role', 'unit', 'className', 'studentId', 'email']) if (!person[key] && second[key]) person[key] = second[key];
    const positions = positionsOf({ ...first, positions: [...positionsOf(first), ...positionsOf(second)] });
    if (positions.length > 1) person.positions = positions;
    return person;
  }

  function normalizeDirectory(input) {
    const records = sourceRecords(input);
    if (records.length > MAX_PEOPLE) throw new Error('人事資料最多 2,000 筆，請縮小檔案後再匯入；本次未匯入任何資料。');
    const output = [], aliases = new Map(), usedIds = new Map();
    records.forEach((record, index) => {
      const person = normalizeRecord(record, index + 1);
      const explicitId = field(record, ['id', 'directoryId']);
      const keys = explicitId ? ['id:' + person.id] : [identityKey(person)];
      if (!explicitId && person.studentId && person.email) keys.push('email:' + folded(person.email));
      const found = keys.map(key => aliases.get(key)).find(value => value !== undefined);
      if (found !== undefined) {
        if (explicitId && folded(output[found].name) !== folded(person.name)) throw new Error('第 ' + (index + 1) + ' 筆識別碼與其他姓名重複，請檢查原始人事資料。');
        output[found] = combine(output[found], person);
      }
      else {
        if (usedIds.has(person.id)) throw new Error('人事資料識別碼重複且來源不一致，請為人員指定不同的 id。');
        const position = output.length;
        usedIds.set(person.id, position); output.push(person);
        keys.forEach(key => aliases.set(key, position));
      }
      if (found !== undefined) keys.forEach(key => aliases.set(key, found));
    });
    return output;
  }

  function mergeDirectory(baseInput, importInput) {
    const base = normalizeDirectory(baseInput), imported = normalizeDirectory(importInput);
    const output = base.map(item => ({ ...item, ...(item.positions ? { positions: item.positions.map(position => ({ ...position })) } : {}) }));
    for (const record of imported) {
      let index = output.findIndex(item => item.id === record.id);
      if (index >= 0 && folded(output[index].name) !== folded(record.name)) throw new Error('人員識別碼 ' + record.id + ' 對應的姓名不一致，本次未匯入任何資料。');
      if (index < 0) index = output.findIndex(item => folded(item.name) === folded(record.name) && folded(item.role) === folded(record.role));
      if (index < 0 && (record.studentId || record.email)) index = output.findIndex(item => (record.studentId && item.studentId && folded(item.studentId) === folded(record.studentId)) || (record.email && item.email && folded(item.email) === folded(record.email)));
      if (index < 0) output.push(record);
      else {
        const current = output[index], merged = combine(current, record);
        // A new local import can refresh contacts while the public key stays put.
        for (const key of ['unit', 'className', 'studentId', 'email']) if (record[key]) merged[key] = record[key];
        output[index] = merged;
      }
    }
    if (output.length > MAX_PEOPLE) throw new Error('合併後超過 2,000 人，本次未匯入任何資料。');
    return output;
  }

  function units(directory) {
    return [...new Set(directory.flatMap(unitGroups).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-TW'));
  }
  function unitGroups(person) {
    const values = [person.unit, ...positionsOf(person).map(position => position.unit)];
    const council = /學生議員|學生議會|議長|議員/.test([person.unit, person.role, ...positionsOf(person).flatMap(position => [position.unit, position.role])].join(' '));
    return [...new Set(values.map(value => /^學生議會/.test(value) ? '學生議會' : value).concat(council ? ['學生議會'] : []))];
  }

  function filterDirectory(directory, options) {
    const query = folded(options && options.query), unit = text(options && options.unit);
    const terms = query.split(/\s+/).filter(Boolean);
    return directory.filter(item => {
      if (unit && !unitGroups(item).includes(unit)) return false;
      const haystack = folded([item.name, item.role, item.unit, item.className, item.studentId, ...positionsOf(item).flatMap(position => [position.role, position.unit])].join(' '));
      return terms.every(term => haystack.includes(term));
    });
  }

  function selectedPerson(person, category, customCategory) {
    return { ...person, ...(person.positions ? { positions: person.positions.map(item => ({ ...item })) } : {}), directoryId: person.id, directorySource: 'personnel', category: own(categories, category) ? category : 'present', ...(text(customCategory ?? person.customCategory) ? {customCategory:text(customCategory ?? person.customCategory).slice(0,100)} : {}) };
  }

  function mergeSelection(participants, selected) {
    const manual = (Array.isArray(participants) ? participants : []).filter(item => !(item && (item.directorySource === 'personnel' || item.directoryId))).map(item => ({ ...item }));
    for (const person of (Array.isArray(selected) ? selected : [])) {
      if (!person || !text(person.name) || !safeId(person.directoryId || person.id)) continue;
      const duplicate = manual.find(item =>
        (item.studentId && person.studentId && folded(item.studentId) === folded(person.studentId)) ||
        (item.email && person.email && folded(item.email) === folded(person.email)) ||
        ((!item.studentId || !person.studentId || folded(item.studentId) === folded(person.studentId)) && folded(item.name) === folded(person.name) && (text(item.unit) && text(person.unit) ? folded(item.unit) === folded(person.unit) : folded(item.role) === folded(person.role))));
      if (duplicate) {
        for (const key of ['role', 'unit', 'className', 'studentId', 'email']) if (!duplicate[key] && person[key]) duplicate[key] = person[key];
      } else manual.push(selectedPerson({ ...person, id: person.directoryId || person.id }, person.category));
    }
    if (manual.length > MAX_PEOPLE) throw new Error('與會名冊合計超過 2,000 人，本次未變更名冊。');
    return manual;
  }

  function renderList(directory, selected) {
    const values = new Map((Array.isArray(selected) ? selected : []).map(item => [item.directoryId || item.id, item]));
    if (!directory.length) return '<p class="personnel-empty">沒有符合條件的人員，請調整搜尋或單位。</p>';
    return directory.map(person => {
      const chosen = values.get(person.id), category = chosen && chosen.category || 'present';
      const positions = [...new Set(positionsOf(person).map(item => [item.unit, item.role].filter(Boolean).join('／')).filter(Boolean))].join('；');
      const school = [person.className && '班級：' + person.className, person.studentId && '學號：' + person.studentId].filter(Boolean).join(' · ');
      const detail = [positions, school].filter(Boolean).join('；');
      return '<div class="personnel-row' + (chosen ? ' is-selected' : '') + '"><label class="personnel-identity"><input type="checkbox" data-personnel-id="' + escape(person.id) + '"' + (chosen ? ' checked' : '') + '><span><strong class="personnel-name">' + escape(person.name) + '</strong>' + (detail ? '<small class="personnel-meta">' + escape(detail) + '</small>' : '') + '</span></label><select class="personnel-category" data-personnel-category="' + escape(person.id) + '" aria-label="' + escape(person.name) + '的出席類別"' + (chosen ? '' : ' disabled') + '>' + Object.entries(categories).filter(([key])=>key==='present'||key==='observer').map(([value, label]) => '<option value="' + value + '"' + (category === value ? ' selected' : '') + '>' + label + '</option>').join('') + '</select>' + (chosen && category === 'custom' ? '<input data-personnel-custom="' + escape(person.id) + '" aria-label="' + escape(person.name) + '自訂出席別" value="' + escape(chosen.customCategory || '') + '" placeholder="自訂出席別" maxlength="100">' : '') + '</div>';
    }).join('');
  }

  function mount(container, options) {
    if (!container || typeof container.querySelector !== 'function') throw new Error('無法顯示人事勾選區。');
    const settings = options || {}, prefix = 'personnel-' + (++mountNumber);
    let directory = normalizeDirectory(settings.directory || []), selected = new Map(), query = '', unit = '', destroyed = false;
    const fail = error => { if (typeof settings.onError === 'function') settings.onError(error); else throw error; };
    const clone = item => selectedPerson(item, item.category);
    const getSelected = () => [...selected.values()].map(clone);
    function assignSelected(values) {
      if (!Array.isArray(values)) throw new Error('已勾選人員須為陣列。');
      if (values.length > MAX_PEOPLE) throw new Error('已勾選人員最多 2,000 人。');
      const next = new Map();
      for (const value of values) {
        const id = typeof value === 'string' ? value : value && (value.directoryId || value.id);
        if (!id) continue;
        const person = directory.find(item => item.id === id);
        if (person) next.set(id, selectedPerson(person, value && value.category, value && value.customCategory));
        else if (value && typeof value === 'object' && value.directorySource === 'personnel' && safeId(id) && text(value.name)) next.set(id, selectedPerson(normalizeRecord({ ...value, id }, next.size + 1), value.category, value.customCategory));
      }
      selected = next;
    }
    assignSelected(settings.selected || []);
    container.innerHTML = '<div class="personnel-controls"><label class="personnel-search" for="' + prefix + '-search">搜尋姓名、職稱、單位、班級或學號<input id="' + prefix + '-search" type="search" autocomplete="off" placeholder="輸入關鍵字"></label><label class="personnel-unit" for="' + prefix + '-unit">篩選單位<select id="' + prefix + '-unit"></select></label></div><div class="personnel-bulk"><label><input type="checkbox" data-personnel-visible>全選目前結果</label><button type="button" class="text-button" data-personnel-clear>清除勾選</button></div><p class="personnel-summary" role="status" aria-live="polite"></p><div class="personnel-list"></div>';
    const searchInput = container.querySelector('input[type="search"]'), unitInput = container.querySelector('.personnel-unit select'), visibleInput = container.querySelector('[data-personnel-visible]'), clearButton = container.querySelector('[data-personnel-clear]'), summary = container.querySelector('.personnel-summary'), list = container.querySelector('.personnel-list');
    function renderUnits() {
      const available = units(directory);
      if (unit && !available.includes(unit)) unit = '';
      unitInput.innerHTML = '<option value="">全部單位</option>' + available.map(value => '<option value="' + escape(value) + '"' + (unit === value ? ' selected' : '') + '>' + escape(value) + '</option>').join('');
    }
    function render() {
      if (destroyed) return;
      const visible = filterDirectory(directory, { query, unit }), count = visible.filter(person => selected.has(person.id)).length;
      list.innerHTML = directory.length ? renderList(visible, getSelected()) : '<p class="personnel-empty">尚未載入人事名冊。可在此頁匯入人事資料後直接勾選。</p>';
      summary.textContent = '顯示 ' + visible.length + '／' + directory.length + ' 人 · 已勾選 ' + selected.size + ' 人';
      visibleInput.disabled = !visible.length; visibleInput.checked = !!visible.length && count === visible.length; visibleInput.indeterminate = count > 0 && count < visible.length;
      clearButton.disabled = !selected.size;
    }
    function emit() { if (typeof settings.onChange === 'function') settings.onChange(getSelected()); }
    function onInput(event) { if (event.target === searchInput) { query = searchInput.value; render(); } }
    function onChange(event) {
      try {
        const target = event.target;
        if (target === unitInput) { unit = unitInput.value; render(); return; }
        if (target === visibleInput) {
          for (const person of filterDirectory(directory, { query, unit })) {
            if (target.checked) { if (!selected.has(person.id)) selected.set(person.id, selectedPerson(person)); }
            else selected.delete(person.id);
          }
        } else if (target.dataset && target.dataset.personnelId) {
          const person = directory.find(item => item.id === target.dataset.personnelId); if (!person) return;
          if (target.checked) selected.set(person.id, selectedPerson(person)); else selected.delete(person.id);
        } else if (target.dataset && target.dataset.personnelCategory) {
          const person = selected.get(target.dataset.personnelCategory); if (!person || !own(categories, target.value)) return;
          person.category = target.value;
        } else if (target.dataset && target.dataset.personnelCustom) {
          const person = selected.get(target.dataset.personnelCustom); if (!person) return;
          person.customCategory = target.value.trim().slice(0,100);
        } else return;
        const focusId = target.dataset && (target.dataset.personnelId || target.dataset.personnelCategory);
        const focusKind = target.dataset && target.dataset.personnelCategory ? 'data-personnel-category' : 'data-personnel-id';
        render();
        const restoreFocus = focusId && list.querySelector('[' + focusKind + '="' + focusId + '"]');
        if (restoreFocus) restoreFocus.focus();
        emit();
      } catch (error) { fail(error); }
    }
    function onClick(event) {
      const button = event.target.closest && event.target.closest('[data-personnel-clear]');
      if (!button || !container.contains(button)) return;
      selected.clear(); render(); emit();
    }
    container.addEventListener('input', onInput); container.addEventListener('change', onChange); container.addEventListener('click', onClick);
    renderUnits(); render();
    return {
      setDirectory(value) {
        const next = normalizeDirectory(value);
        directory = next;
        for (const person of directory) if (selected.has(person.id)) selected.set(person.id, selectedPerson(person, selected.get(person.id).category, selected.get(person.id).customCategory));
        renderUnits(); render();
      },
      setSelected(value) { assignSelected(value); render(); },
      getSelected,
      getDirectory() { return directory.map(item => ({ ...item, ...(item.positions ? { positions: item.positions.map(position => ({ ...position })) } : {}) })); },
      destroy() { destroyed = true; container.removeEventListener('input', onInput); container.removeEventListener('change', onChange); container.removeEventListener('click', onClick); container.replaceChildren(); }
    };
  }

  return { MAX_PEOPLE, normalizeDirectory, mergeDirectory, filterDirectory, units, mergeSelection, renderList, mount };
});
