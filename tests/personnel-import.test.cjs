const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRows } = require('../personnel-import.js');

const headers = ['職稱', '', '班級', '學號', '姓名', '電話', '電子信箱', 'LINE ID', 'IG', '生日'];
const officer = (a, b, name, id, email = '') => [a, b, '測試一甲', id, name, '不要匯入的電話', email, '不要匯入的社群', '', '不要匯入的生日'];

test('recognizes source layout and carries sections and department-qualified titles', () => {
  const source = [headers,
    ['會本部'],
    officer('會長', '', '測試甲', 'TEST001', 'test-a@example.org'),
    ['學生行政執行會'],
    officer('執行長', '執行長', '測試乙', 'TEST002', 'test-b@example.org'),
    officer('', '副執行長', '測試丙', 'TEST003', 'test-c@example.org'),
    officer('行銷部', '部長', '測試丁', 'TEST004', 'test-d@example.org'),
    officer('', '次長', '測試戊', 'TEST005', 'test-e@example.org'),
    ['學生議會'],
    officer('議長', '', '測試己', 'TEST006', 'test-f@example.org'),
    ['秘書處', '秘書長'],
    ['', '實習秘書'],
    officer('程序委員會', '主委', '測試庚', 'TEST007', 'test-g@example.org'),
    ['學生評議會'],
    officer('評議長', '', '測試辛', 'TEST008', 'test-h@example.org'),
  ];
  const original = JSON.stringify(source);
  const { entries, warnings } = parseRows(source);
  assert.equal(entries.length, 8);
  assert.deepEqual(entries.map(p => [p.role, p.unit]), [
    ['會長', '會本部'], ['執行長', '學生行政執行會'], ['副執行長', '學生行政執行會'],
    ['行銷部 部長', '學生行政執行會／行銷部'], ['行銷部 次長', '學生行政執行會／行銷部'],
    ['議長', '學生議會'], ['程序委員會 主委', '學生議會／程序委員會'], ['評議長', '學生評議會'],
  ]);
  assert.deepEqual(warnings, []);
  assert.equal(JSON.stringify(source), original, 'source is not mutated');
  for (const person of entries) {
    assert.deepEqual(Object.keys(person).sort(), ['name', 'role', 'unit', 'studentId', 'className', 'email'].sort());
    assert.ok(!JSON.stringify(person).includes('不要匯入'));
  }
});

test('merges compatible multiple positions using the exact private-import title format', () => {
  const { entries } = parseRows([headers, ['學生議會'],
    officer('法制委員會', '主委', '測試甲', 'TEST001', 'test@example.org'),
    officer('程序委員會', '主委', '測試甲', 'TEST001', 'test@example.org')]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].role, '法制委員會 主委、程序委員會 主委');
  assert.equal(entries[0].unit, '學生議會／法制委員會、學生議會／程序委員會');
  assert.equal(entries[0].email, 'test@example.org');
});

test('accepts empty new-student table and skips unrelated statistics cells', () => {
  assert.deepEqual(parseRows([['班級', '學號', '姓名', '電子信箱', '生日'], [], []]), { entries: [], warnings: [] });
  const rows = [headers, ['', '', '', '', '', '', '', '', '', '', '', '合計', 99]];
  assert.deepEqual(parseRows(rows), { entries: [], warnings: [] });
  const populated = parseRows([['班級', '學號', '姓名', '電子信箱', '生日'], ['測試一乙', 'TEST001', '測試甲', 'test@example.org', '排除']]);
  assert.equal(populated.entries[0].role, '');
  assert.equal(populated.entries[0].unit, '新生');
  assert.ok(!JSON.stringify(populated).includes('排除'));
});

test('rejects unknown column order and malformed matrices explicitly', () => {
  assert.throws(() => parseRows([['姓名', '學號', '信箱']]), /無法辨識/);
  assert.throws(() => parseRows('not a matrix'), /工作表列資料/);
  assert.throws(() => parseRows([null]), /工作表列資料/);
});

test('does not infer or silently choose an invalid or conflicting email', () => {
  const invalid = parseRows([headers, officer('會長', '', '測試甲', 'TEST001', 'not-an-email')]);
  assert.equal(invalid.entries[0].email, '');
  assert.equal(invalid.warnings.length, 1);
  assert.ok(!invalid.warnings[0].includes('not-an-email'));
  const conflict = parseRows([headers,
    officer('法制委員會', '主委', '測試甲', 'TEST001', 'a@example.org'),
    officer('程序委員會', '主委', '測試甲', 'TEST001', 'b@example.org')]);
  assert.equal(conflict.entries[0].email, '');
  assert.equal(conflict.warnings.length, 1);
  assert.throws(() => parseRows([headers,
    officer('會長', '', '測試甲', 'TEST001'),
    officer('副會長', '', '測試乙', 'TEST001')]), /同一學號但姓名不同/);
});
