const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const JSZip = require('../vendor/jszip.min.js');
const metadata = require('../templates/metadata.json').templates;
const originalPath = path.join(__dirname, '../../../會議六寶公版', metadata.signin.sourceName);
const publicPath = path.join(__dirname, '../templates/signin.docx');

function clearSampleText(xml) {
  const tables = [...xml.matchAll(/<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g)];
  assert.equal(tables.length, 2, 'The source signup table structure changed.');
  const roster = tables[1];
  const rows = [...roster[0].matchAll(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g)];
  assert.equal(rows.length, 16, 'Source signup requires a header and 15 body rows.');
  let changed = 0;
  const cleanRoster = roster[0].replace(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g, (row, offset) => {
    if (offset === rows[0].index) return row;
    const cells = [...row.matchAll(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g)];
    assert.equal(cells.length, 7, 'Source signup requires seven columns.');
    let result = row;
    for (const cell of cells.slice(1, 4).reverse()) {
      const cleaned = cell[0].replace(/(<w:t(?:\s[^>]*)?>)([\s\S]*?)(<\/w:t>)/g, (_, open, text, close) => {
        if (text) changed += 1;
        return open + close;
      });
      result = result.slice(0, cell.index) + cleaned + result.slice(cell.index + cell[0].length);
    }
    return result;
  });
  return { xml: xml.slice(0, roster.index) + cleanRoster + xml.slice(roster.index + roster[0].length), changed };
}

test('public signup metadata distinguishes the sanitized derivative from the retained original', () => {
  const original = fs.readFileSync(originalPath);
  const published = fs.readFileSync(publicPath);
  const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  assert.equal(metadata.signin.publicSanitized, true);
  assert.equal(metadata.signin.originalSha256, hash(original));
  assert.equal(metadata.signin.sha256, hash(published));
  assert.notEqual(metadata.signin.sha256, metadata.signin.originalSha256);
  assert.match(metadata.signin.sanitizationReason, /班級、學號及姓名/);
  assert.equal(metadata.signin.originalSha256, 'c83b00c8201930064010ae1fdde5120c65af11f9b43fd2feff37bee7979c9e53');
});

test('only 32 sample text-node contents are cleared, with all layout and opaque package parts unchanged', async () => {
  const original = await JSZip.loadAsync(fs.readFileSync(originalPath));
  const published = await JSZip.loadAsync(fs.readFileSync(publicPath));
  assert.deepEqual(Object.keys(published.files), Object.keys(original.files));
  for (const [name, source] of Object.entries(original.files)) {
    if (source.dir) continue;
    if (name === 'word/document.xml') {
      const expected = clearSampleText(await source.async('string'));
      assert.equal(expected.changed, 32, 'Unexpected source signup sample-node count.');
      assert.equal(await published.file(name).async('string'), expected.xml, 'Changes outside approved sample text slots.');
    } else {
      assert.ok((await published.file(name).async('nodebuffer')).equals(await source.async('nodebuffer')), 'A preserve-only package part changed.');
    }
  }
  const clean = clearSampleText(await published.file('word/document.xml').async('string'));
  assert.equal(clean.changed, 0, 'A sample class, student ID or name remains in the public signup roster.');
});
