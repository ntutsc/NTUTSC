(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MeetingFormChoices = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const locations = Object.freeze(['學生活動中心三樓學生議會辦公室', '學生活動中心三樓公共空間', '學生活動中心三樓學生自治會辦公室']);
  const clean = value => String(value == null ? '' : value).trim();
  function people(directory) {
    const names = new Map();
    for (const person of Array.isArray(directory) ? directory : []) {
      const name = clean(person && person.name); if (!name) continue;
      if (!names.has(name)) names.set(name, new Set());
      for (const detail of [clean(person.unit), clean(person.role)].filter(Boolean)) names.get(name).add(detail);
    }
    return [...names].map(([value, details]) => ({ value, label: value + (details.size ? '（' + [...details].join('／') + '）' : '') }));
  }
  function committees(reference, directory) {
    const values = ['學生議會', ...(reference && Array.isArray(reference.committees) ? reference.committees : [])];
    for (const person of Array.isArray(directory) ? directory : []) for (const unit of clean(person && person.unit).split(/[／/、]/)) if (/委員會$/.test(unit)) values.push(unit === '學權委員會' ? '學生權益委員會' : unit);
    return [...new Set(values.map(clean).filter(Boolean))].map(value => ({ value, label: value }));
  }
  function units(directory) {
    const values = [];
    for (const person of Array.isArray(directory) ? directory : []) {
      for (const unit of clean(person && person.unit).split(/[、\r\n]+/)) {
        const value = clean(unit); if (value) values.push(value);
      }
    }
    return [...new Set(values)].map(value => ({ value, label: value }));
  }
  function selection(value, options) {
    const current = clean(value);
    return { value: !current ? '' : options.some(item => item.value === current) ? current : '__custom__', custom: !!current && !options.some(item => item.value === current) };
  }
  return Object.freeze({ locations, people, committees, units, selection });
});
