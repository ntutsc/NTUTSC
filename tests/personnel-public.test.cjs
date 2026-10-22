const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const personnel = require('../personnel.js');

const siteRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(siteRoot, '..', '..');
// Private fixture remains outside all source and distribution assets.
const privateRoot = path.join(workspaceRoot, 'tmp', 'personnel_20261015');
const privatePayload = JSON.parse(fs.readFileSync(path.join(privateRoot, 'personnel.private.json'), 'utf8'));
const approvedPayload = JSON.parse(fs.readFileSync(path.join(privateRoot, 'public-personnel.json'), 'utf8'));
const summary = JSON.parse(fs.readFileSync(path.join(privateRoot, 'summary.json'), 'utf8'));
const account = 'ntut_sc@mail.ntut.edu.tw';

function loadPublic(source) {
  const context = {};
  vm.runInNewContext(source, context);
  return JSON.parse(JSON.stringify(context.MeetingPersonnelDirectory));
}
const published = loadPublic(fs.readFileSync(path.join(siteRoot, 'personnel-data.js'), 'utf8'));

function allFiles(root) {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(root, entry.name);
    assert.equal(entry.isSymbolicLink(), false, 'Distribution contains an unexpected link.');
    return entry.isDirectory() ? allFiles(target) : [target];
  });
}

test('public directory contains exactly the approved 32 names, titles, units, classes and student IDs', () => {
  assert.equal(published.length, 32, 'Unexpected public personnel count.');
  assert.equal(new Set(published.map(p => p.id)).size, 32, 'Public IDs must be unique.');
  assert.equal(new Set(published.map(p => p.name)).size, 32, 'Public names must be unique in this source.');
  for (let i = 0; i < published.length; i += 1) {
    const person = published[i];
    assert.ok(Object.keys(person).sort().join(',') === 'className,id,name,role,studentId,unit', 'Public directory includes an unapproved field or omits an approved field.');
    assert.ok(person.name && person.role, 'Every public person requires a name and position title.');
    for (const field of ['id', 'name', 'role']) {
      assert.ok(person[field] === approvedPayload.entries[i][field], 'Public directory differs from approved name and title extraction.');
    }
    const local = privatePayload.entries.find(entry => entry.id === person.id);
    assert.ok(local, 'Public personnel has no corresponding local source record.');
    for (const field of ['unit', 'className', 'studentId']) {
      assert.ok(person[field] === local[field], 'An approved public unit, class or student ID differs from its source.');
    }
    const expectedId = 'person-22-' + crypto.createHash('sha256').update(person.name + '\n' + person.role).digest('hex').slice(0, 16);
    assert.ok(person.id === expectedId, 'Public identity must depend only on approved public fields.');
  }
});

test('local enrichment aligns all 32 people without duplicate entries or public contact changes', () => {
  assert.equal(privatePayload.entries.length, 32, 'Unexpected local personnel count.');
  const original = JSON.stringify(published);
  const merged = personnel.mergeDirectory(published, privatePayload);
  assert.equal(merged.length, 32, 'Local enrichment duplicated a public person.');
  for (let i = 0; i < merged.length; i += 1) {
    const local = privatePayload.entries[i];
    const result = merged[i];
    for (const field of ['id', 'name', 'role', 'unit', 'className', 'studentId', 'email']) {
      assert.ok(result[field] === local[field], 'Local enrichment lost or mismatched a source field.');
    }
  }
  assert.ok(JSON.stringify(published) === original, 'Local enrichment mutated the public directory.');
});

test('distribution has no private email values, local paths, workbook or local-import payload', () => {
  const dist = path.join(siteRoot, 'dist', 'client');
  const files = allFiles(dist);
  const framework = new Set(['.assetsignore', '_headers', 'vinext-client-entry-manifest.json']);
  const meetingFiles = files.filter(file => { const relative = path.relative(dist, file).replace(/\\/g, '/'); return !relative.startsWith('_next/') && !relative.startsWith('.vite/') && !framework.has(relative); });
  assert.equal(meetingFiles.length, 45, 'Unexpected public meeting asset count.');
  const privateValues = new Set(privatePayload.entries.map(p => p.email === account ? '' : p.email).filter(Boolean));
  const forbiddenNames = /(?:\.xlsx$|\.private\.|public-personnel\.json|summary\.json)/i;
  // The workbook's display filename may appear in the import instructions;
  // neither its private absolute path nor the extraction directory may appear.
  const forbiddenPaths = [/C:[\\/]Users[\\/]CAIZONGDAI/i, /personnel_20261015/i];
  const textFiles = files.filter(file => /\.(?:js|css|html|txt|json)$/i.test(file));
  assert.ok(textFiles.length > 15, 'Expected textual distribution assets were not scanned.');
  for (const file of files) {
    assert.equal(forbiddenNames.test(path.basename(file)), false, 'A private file is included in distribution.');
  }
  for (const file of textFiles) {
    const source = fs.readFileSync(file, 'utf8');
    const relative = path.relative(dist, file);
    for (const value of privateValues) {
      assert.equal(source.toLowerCase().includes(value.toLowerCase()), false, 'A private personnel email appears in public asset ' + relative + '.');
      const escaped = [...value].map(char => char.codePointAt(0) > 127 ? '\\u' + char.codePointAt(0).toString(16).padStart(4, '0') : char).join('');
      if (escaped !== value) assert.equal(source.toLowerCase().includes(escaped.toLowerCase()), false, 'An escaped private personnel value appears in public asset ' + relative + '.');
    }
    for (const pattern of forbiddenPaths) assert.equal(pattern.test(source), false, 'A local private path appears in public asset ' + relative + '.');
  }
  const distributed = loadPublic(fs.readFileSync(path.join(dist, 'personnel-data.js'), 'utf8'));
  assert.equal(distributed.length, 32, 'Distributed public directory is missing.');
  assert.ok(JSON.stringify(distributed) === JSON.stringify(published), 'Distributed personnel differs from the approved source version.');
});

test('personnel source provenance reconciles to 34 positions and source workbook remains unchanged', () => {
  assert.equal(summary.positionRecords, 34);
  assert.equal(summary.uniquePeople, 32);
  assert.equal(summary.peopleWithMultiplePositions, 2);
  assert.equal(summary.peopleWithValidEmail, 32);
  assert.ok(summary.sourceUnmodified === true, 'Extraction changed its source workbook.');
  assert.ok(summary.invalidEmailCells.length === 0 && summary.conflicts.length === 0, 'Extraction has unresolved source conflicts.');
  const hash = crypto.createHash('sha256').update(fs.readFileSync(summary.sourceFile)).digest('hex');
  assert.ok(hash === summary.sourceSha256, 'Source workbook changed after extraction.');
});

test('specified account requires server-confirmed authorization before cloud dispatch', () => {
  const html = fs.readFileSync(path.join(siteRoot, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(siteRoot, 'dist', 'client', 'app.js'), 'utf8');
  assert.ok(html.includes('value="' + account + '"'), 'Requested account is missing.');
  assert.ok(html.includes('只有授權承辦人'), 'Account authorization state is unclear.');
  assert.ok(/id="sendMeeting"[^>]*\bdisabled\b/.test(html), 'Sending must remain disabled without authorization.');
  assert.ok(app.includes("requestedAccount:'" + account + "'") && app.includes('deliveryConnection.canSend'), 'Requested account must not imply a connected account.');
  const client = require('../cloud-delivery.js');
  assert.equal(client.accountStatus({ configured:true, signedIn:true, connected:true, canSend:true, account:'another@example.com' }).canSend, false);
  assert.equal(client.accountStatus({ configured:true, signedIn:true, connected:false, canSend:true, account }).canSend, false);
});
