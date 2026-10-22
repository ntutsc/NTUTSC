(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MeetingParagraphs = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function chineseNumber(value, formal) {
    const digits = formal ? '零壹貳參肆伍陸柒捌玖' : '零一二三四五六七八九';
    const units = formal ? ['', '拾', '佰', '仟'] : ['', '十', '百', '千'];
    const number = Math.max(1, Math.floor(Number(value) || 1));
    if (number >= 10000) return String(number);
    let result = '', zero = false;
    const source = String(number);
    for (let index = 0; index < source.length; index++) {
      const digit = Number(source[index]), position = source.length - index - 1;
      if (!digit) { if (result) zero = true; continue; }
      if (zero) result += digits[0];
      if (!(digit === 1 && position === 1 && !result && !formal)) result += digits[digit];
      result += units[position]; zero = false;
    }
    return result;
  }
  function prefixFor(level, count) {
    return level === 0 ? chineseNumber(count, true) + '、' : level === 1 ? chineseNumber(count, false) + '、' : level === 2 ? '(' + chineseNumber(count, false) + ')' : count + '.';
  }
  function marker(line) {
    const normalized = line.normalize('NFKC');
    const patterns = [
      [0, /^[壹貳贰參叁肆伍陸陆柒捌玖拾佰仟]+[、.]/],
      [1, /^[一二三四五六七八九十百千〇零]+[、.]/],
      [2, /^\([一二三四五六七八九十百千〇零壹貳贰參叁肆伍陸陆柒捌玖拾佰仟]+\)/],
      [2, /^\d{1,3}\)/],
      [3, /^\(\d{1,3}\)/],
      [3, /^\d{1,3}[.、](?!\d)/]
    ];
    for (const [rank, expression] of patterns) {
      const match = normalized.match(expression);
      if (match) return { rank, text: line.slice(match[0].length).trim() };
    }
    return null;
  }
  function parse(input, options) {
    const baseLevel = options && options.baseLevel === 1 ? 1 : 0;
    const source = Array.isArray(input) ? input.map(value => value == null ? '' : String(value)).join('\n') : input == null ? '' : String(input);
    const lines = source.replace(/\r\n?/g, '\n').split('\n').map(raw => {
      const indentation = (raw.match(/^[ \t　]*/) || [''])[0];
      const indent = [...indentation].reduce((total, character) => total + (character === '\t' ? 4 : character === '　' ? 2 : 1), 0);
      const text = raw.trim();
      return { text, indent, marker: text ? marker(text) : null };
    }).filter(line => line.text);
    const ranks = lines.filter(line => line.marker).map(line => line.marker.rank);
    const shallowest = ranks.length ? ranks.reduce((minimum, rank) => Math.min(minimum, rank), 3) : baseLevel;
    const indentBase = lines.length ? lines.reduce((minimum, line) => Math.min(minimum, line.indent), Infinity) : 0;
    const counters = [0, 0, 0, 0], records = [];
    let previousIndent = 0;
    for (const line of lines) {
      const prior = records[records.length - 1];
      const continuation = !line.marker && (line.indent > previousIndent || /^(?:https?:\/\/\S+|(?:上次會議字號|表決資料|來源)[：:])/i.test(line.text));
      if (prior && continuation) {
        prior.text += '\n' + line.text;
        prior.formattedText = prior.prefix + prior.text;
        continue;
      }
      // Explicit marker styles carry the hierarchy. Leading spaces can be lost
      // when a saved field is trimmed, so never promote an explicit sibling
      // merely because another sibling kept its display indentation.
      const level = Math.min(3, line.marker ? baseLevel + line.marker.rank - shallowest : baseLevel + Math.floor((line.indent - indentBase) / 2));
      const text = line.marker ? line.marker.text : line.text.replace(/^[-*•●]\s+/, '');
      if (!text) continue;
      // A standalone URL or tracking line is content, never a fabricated list item.
      const plain = !line.marker && /^(?:https?:\/\/\S+|(?:上次會議字號|表決資料|來源)[：:])/i.test(line.text);
      const prefix = plain ? '' : prefixFor(level, ++counters[level]);
      if (!plain) for (let child = level + 1; child < counters.length; child++) counters[child] = 0;
      records.push({ level, prefix, text, formattedText: prefix + text });
      previousIndent = line.indent;
    }
    return records;
  }
  function plainText(input, options) {
    return parse(input, options).map(record => {
      const lines = record.text.split('\n');
      return '  '.repeat(record.level) + record.prefix + lines[0] + lines.slice(1).map(line => '\n' + '  '.repeat(Math.min(4, record.level + 1)) + line).join('');
    }).join('\n');
  }
  return Object.freeze({ parse, plainText, chineseNumber });
});
