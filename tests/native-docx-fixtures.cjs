/* Execute the actual browser exporter with a standards-compliant test DOM.
 * The fetch stub can only read blank local templates: user data cannot leave.
 * Test DOM only: vendored @xmldom/xmldom 0.9.12 in ./vendor/xmldom.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { DOMParser, XMLSerializer } = require('./vendor/xmldom');
const JSZip = require('../vendor/jszip.min.js');
const root = path.join(__dirname, '..');
const fixtureRoot = path.resolve(root, '../../tmp/meeting_online_20261015');
const upgradeFixtureRoot = path.resolve(root, '../../tmp/meeting_minutes_upgrade_20261015');
const TYPES = ['notice', 'signin', 'establishment', 'proposal', 'resolutions', 'minutes'];

function environment(overrides = {}) {
  const requests = [];
  const context = {
    DOMParser, XMLSerializer, JSZip, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer,
    DataView, Blob, URL, AbortController, setTimeout, clearTimeout, crypto: webcrypto,
    atob, document: { baseURI: 'https://meetings.example.test/app/' },
    location: { origin: 'https://meetings.example.test' },
    fetch: async (href, options) => {
      const url = new URL(href); requests.push({ href, options });
      if (url.origin !== 'https://meetings.example.test' || !/^\/app\/templates\/[a-z]+\.docx$/.test(url.pathname) || options.method) throw new Error('Only a same-origin blank template GET is permitted');
      const b = fs.readFileSync(path.join(root, url.pathname.replace('/app/', '')));
      return { ok: true, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
    },
    ...overrides
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'document-paragraphs.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'meeting-form.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'native-docx.js'), 'utf8'), context);
  return { api: context.MeetingNativeDocx, requests, context };
}
function sample() {
  return {
    meetingName: '115年10月第一次學權常會', reference: 'SC-220015', headerTitle: '115年學權委員會',
    date: '2026/10/15', calendar: 'auto', time: '下午 2:30', dateTimeLabel: '中華民國115年10月15日 星期四 14：30',
    location: '學生活動中心三樓會議室', chair: '陳主席', convener: '林召集人', recorder: '王紀錄',
    recipient: '各委員', issueDate: '115/10/10', priority: '普通件', meetingKind: '常會', coSigners: '林一、王二、陳三',
    reason: '審議自習空間使用改善案', outline: '壹、主席致詞\n貳、提案討論\n參、散會',
    subject: '自習空間開放時間調查案', explanation: '依同學反映蒐集開放時段需求。', discussion: '校園自習空間使用統計',
    proposalAuthor: '學權工作小組', proposalUnit: '學生議會學權委員會', proposalDate: '115/10/11', proposalTime: '下午 2:05',
    trackingCode: 'SC-220014', nextCode: '', proposalMethod: '由學權工作小組於下次會議報告。',
    expectedCount: '20', attendanceCount: '18', absentCount: '2', adjournTime: '16：00',
    actualAttendees: '林一、陳主席、王紀錄', actualObservers: '教務處代表',
    minutesBody: '壹、主席致詞\n主席宣布開會。\n貳、提案討論\n決議：於下次會議提出需求調查結果。',
    resolutions: [{ text: '於下次會議提出需求調查結果。', status: 'confirmed' }],
    participants: Array.from({ length: 20 }, (_, i) => ({ name: `委員${String(i + 1).padStart(2, '0')}`, className: '化工三甲', studentId: `112320${String(i + 1).padStart(3, '0')}`, category: 'present' })),
    attachments: [{ name: '討論資料.pdf' }]
  };
}
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAYAAACM/rhtAAAAhUlEQVR4nO3YsQkDQQwF0fHgolzOlrblXFnGgRPDgcEcO2fuJVIopOQjuPzm9m4mbIQMeLyqxN33Jl9lflwyv0GJkziJkziJkziJkziJkziJkziJkzg5W9zac0SgHV9Eu/wG5V9OPBYlbYmTOImTOImTOImTOImTOImTODlbmpmxT6urB7hwsCfPQQhQlGHWJgAAAABJRU5ErkJggg==';
async function writeFixture(api, name, kind, data, dir = 'samples') {
  const folder = path.join(fixtureRoot, dir); fs.mkdirSync(folder, { recursive: true });
  const blob = await api.generate(kind, data);
  fs.writeFileSync(path.join(folder, name + (kind === 'all' ? '.zip' : '.docx')), Buffer.from(await blob.arrayBuffer()));
  fs.writeFileSync(path.join(folder, name + '.json'), JSON.stringify({ type: kind, data }, null, 2));
}
async function fixtures() {
  const { api } = environment();
  for (const kind of TYPES) await writeFixture(api, kind, kind, sample());
  const roles = { notice: 'chair', signin: 'chair', establishment: 'convener', proposal: 'proposer', resolutions: 'procedure', minutes: 'recorder' };
  for (const [kind, role] of Object.entries(roles)) await writeFixture(api, kind + '_seal', kind, { ...sample(), stamps: [{ dataUrl: PNG, role, widthMm: 23, offsetX: 2, offsetY: -1, rotation: 7, opacity: .7, documents: [kind] }] });
  for (const kind of ['establishment', 'proposal']) await writeFixture(api, kind + '_three_seals', kind, { ...sample(), stamps: [1, 2, 3].map(i => ({ dataUrl: PNG, role: 'cosigner' + i, documents: [kind] })) });
  await writeFixture(api, 'all', 'all', sample());
  await writeFixture(api, 'minutes_ladder', 'minutes', { ...sample(), resolutions: [], adjournTime: '', minutesBody: '壹、主席致詞\n\n一、討論事項\n1. 重點\n1) 次項\n(1) 細目\n\n貳、散會\n無 / 略' });
  await writeFixture(api, 'minutes_long', 'minutes', { ...sample(), minutesBody: Array.from({ length: 32 }, (_, i) => `${i + 1}. 第${i + 1}項討論：請各委員依程序確認調查範圍並於期限內提出修正建議。`).join('\n') });
  const proposal = sample(); delete proposal.issueDate; Object.assign(proposal, { proposalDate: '115/3/3', proposalTime: '9:5', explanation: '第一個說明\n第二個說明', discussion: '相關資料\nhttps://example.com/a', attachments: [{ name: '討論資料.pdf', purpose: '背景資料' }] });
  await writeFixture(api, 'proposal_dates', 'proposal', proposal); await writeFixture(api, 'notice_dates', 'notice', proposal);
  const voting = sample(); voting.resolutions[0] = { ...voting.resolutions[0], status: 'pending', voteFor: '12', voteAgainst: '3', outcome: 'amended', amendment: '改為下月報告', owner: '工作小組', dueDate: '115/11/01' };
  await writeFixture(api, 'resolutions_voting', 'resolutions', voting);
  for (const kind of TYPES) await writeFixture(api, kind + '_blank', kind, {}, 'blank');
  console.log('Native DOCX fixtures:', fixtureRoot);
}
async function upgradeFixtures() {
  const { api } = environment(), folder = path.join(upgradeFixtureRoot, 'samples'); fs.mkdirSync(folder, { recursive: true });
  const qaStamp = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(root, 'assets/council-logo.jpg')).toString('base64');
  const hierarchy = '壹、主席致詞\n一、報告事項\n1)工作項目\n(1)第一細項\n(2)第二細項\n二、討論事項\n1)第二項工作\n(1)新細項\n貳、散會';
  const proposals = { meetingName: '四層段落與留白測試', reference: 'SC-220020', headerTitle: '學生議會', explanation: '說明第一點\n說明第二點', discussion: '一、參考文件\nhttps://example.com/doc\n二、其他資料', proposalMethod: '一、送審\n(一)確認資料\n1.辦理期限' };
  const specimens = [
    ['minutes_blank', 'minutes', {}],
    ['proposal_cosigners_blank_names', 'proposal', { meetingName: '連署章留白測試', stamps: [1, 2, 3].map(i => ({ role: 'cosigner' + i, dataUrl: qaStamp, documents: ['proposal'] })) }],
    ['establishment_hierarchy', 'establishment', { meetingName: '會議大綱層級測試', outline: hierarchy }],
    ['proposal_hierarchy', 'proposal', proposals],
    ['minutes_hierarchy', 'minutes', { ...sample(), minutesBody: hierarchy + '\n參、逐項追蹤\n' + Array.from({ length: 30 }, (_, i) => `一、追蹤第${i + 1}案，請工作小組核對會議資料並彙整辦理進度。`).join('\n'), resolutions: [] }]
  ];
  for (const [name, type, data] of specimens) {
    const blob = await api.generate(type, data);
    fs.writeFileSync(path.join(folder, name + '.docx'), Buffer.from(await blob.arrayBuffer()));
    fs.writeFileSync(path.join(folder, name + '.json'), JSON.stringify({ type, data }, null, 2));
  }
  console.log('Meeting paragraph and blank-field QA fixtures:', upgradeFixtureRoot);
}
module.exports = { environment, sample, TYPES, PNG, fixtureRoot, upgradeFixtureRoot, upgradeFixtures };
if (require.main === module) (process.argv.includes('--upgrade') ? upgradeFixtures() : fixtures()).catch(e => { console.error(e); process.exitCode = 1; });
