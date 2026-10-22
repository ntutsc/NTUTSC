const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const client = require('../ai-services.js');
const serverModule = import('../server/ai-services.mjs');
const ORIGIN = 'https://meeting.example.chatgpt.site';
const SOURCES = [{ sourceLine: 1, sourceText: '委員：討論公共空間使用，尚未表決。' }, { sourceLine: 2, sourceText: '主席：決議：請秘書處彙整意見，送下次會議。' }];
const OUTPUT = { minutesText: '壹、公共空間使用\n委員討論使用情形，尚未表決。', resolutions: [{ text: '請秘書處彙整意見，送下次會議。', sourceLine: 2, sourceText: SOURCES[1].sourceText }] };
const input = overrides => ({ provider: 'chatgpt', apiKey: 'synthetic-private-api-key', sources: SOURCES, context: '', references: '', ...overrides });
function request(body = input(), settings = {}) {
  const headers = { 'content-type': 'application/json', origin: settings.origin || ORIGIN };
  if (settings.user !== null) headers['oai-authenticated-user-id'] = 'site-user';
  if (settings.contentLength) headers['content-length'] = String(settings.contentLength);
  return new Request(ORIGIN + (settings.path || '/api/ai/organize'), { method: settings.method || 'POST', headers, ...(settings.method === 'GET' ? {} : { body: JSON.stringify(body) }), ...(settings.signal ? { signal: settings.signal } : {}) });
}
async function harness(options = {}) {
  const { createAIServices } = await serverModule, calls = [];
  const api = createAIServices({ fetch: async (url, init) => {
    calls.push({ url, init });
    if (options.throw) throw new TypeError('synthetic-private-provider-error-key');
    if (options.respond) return options.respond(url, init);
    if (options.status) return new Response('synthetic-private-provider-error-key', { status: options.status, headers: { location: 'https://evil.example/steal?secret=synthetic-private-api-key' } });
    const generated = JSON.stringify(options.output || OUTPUT);
    return url.includes('generativelanguage') ? Response.json({ candidates: [{ finishReason: options.finishReason || 'STOP', content: { parts: [{ text: generated }] } }] }) : Response.json({ status: options.finishReason || 'completed', output: [{ type: 'reasoning', summary: [] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: generated }] }] });
  } });
  return { api, calls, handle(body, settings) { return api.handleAIServices(request(body, settings)); } };
}

test('online AI needs a same-origin signed-in explicit POST; does not depend on Google connection', async () => {
  const h = await harness();
  assert.equal(await h.api.handleAIServices(new Request(ORIGIN + '/not-ai')), null);
  assert.equal((await h.handle(input(), { method: 'GET' })).status, 405);
  assert.equal((await h.handle(input(), { user: null })).status, 401);
  assert.equal((await h.handle(input(), { origin: 'https://evil.example' })).status, 403);
  assert.equal(h.calls.length, 0);
  assert.equal((await h.handle(input())).status, 200);
});

test('OpenAI Responses request has strict schema and store=false; key only in provider auth header', async () => {
  const h = await harness(), response = await h.handle(input()), data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data)); assert.equal(data.aiCompleted, true); assert.equal(data.truncated, false);
  assert.equal(h.calls.length, 1); const call = h.calls[0], body = JSON.parse(call.init.body);
  assert.equal(call.url, 'https://api.openai.com/v1/responses'); assert.equal(call.init.redirect, 'manual'); assert.equal(call.init.headers.authorization, 'Bearer synthetic-private-api-key');
  assert.equal(body.store, false); assert.equal(body.model, 'gpt-5.4'); assert.equal(body.text.format.type, 'json_schema'); assert.equal(body.text.format.strict, true); assert.equal(body.text.format.schema.additionalProperties, false);
  assert.doesNotMatch(call.url + call.init.body + JSON.stringify(data), /synthetic-private-api-key/);
  assert.equal(data.resolutions[0].sourceLine, 2); assert.equal(data.resolutions[0].sourceText, SOURCES[1].sourceText); assert.match(data.minutesText, /決議：請秘書處/);
  assert.match(response.headers.get('cache-control'), /no-store/);
});

test('Codex uses the same OpenAI endpoint with its model and Gemini uses fixed generateContent with header key', async () => {
  const h = await harness();
  const codex = await h.handle(input({ provider: 'codex' })); assert.equal(codex.status, 200); assert.equal(JSON.parse(h.calls[0].init.body).model, 'gpt-6-sol');
  const gemini = await h.handle(input({ provider: 'gemini' })); assert.equal(gemini.status, 200);
  const call = h.calls[1], body = JSON.parse(call.init.body);
  assert.equal(call.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(call.init.headers['x-goog-api-key'], 'synthetic-private-api-key'); assert.equal(body.generationConfig.responseMimeType, 'application/json'); assert.equal(body.generationConfig.responseSchema.type, 'OBJECT');
  assert.doesNotMatch(call.url + call.init.body, /synthetic-private-api-key/);
});

test('custom models are IDs rather than arbitrary URLs or paths', async () => {
  const h = await harness();
  assert.equal((await h.handle(input({ model: 'gpt-5.4-mini' }))).status, 200);
  for (const model of ['https://evil.example', '../../steal', 'gemini:foo', 'model?key=secret', 'model\nheader']) assert.equal((await h.handle(input({ model }))).status, 400);
  for (const provider of ['evil', '__proto__', 'constructor']) assert.equal((await h.handle(input({ provider }))).status, 400);
  assert.equal(h.calls.length, 1);
});

test('input guards bound a network chunk without imposing a complete-transcript limit', async () => {
  const h = await harness();
  assert.equal((await h.handle(input({ sources: [{ sourceLine: 1, sourceText: '字'.repeat(12001) }] }))).status, 413);
  assert.equal((await h.handle(input({ apiKey: 'short' }))).status, 400);
  assert.equal((await h.handle(input({ apiKey: 'contains\nsecret' }))).status, 400);
  assert.equal((await h.handle(input({ sources: [{ sourceLine: 0, sourceText: '文字' }] }))).status, 400);
  assert.equal((await h.handle(input(), { contentLength: 180000 })).status, 413);
  assert.equal(h.calls.length, 0);
});

for (const status of [301, 302, 307, 308, 400, 401, 403, 429, 500]) test('provider error ' + status + ' is redacted and redirects are never followed', async () => {
  const h = await harness({ status }); const response = await h.handle(input()), data = await response.json();
  assert.ok(response.status >= 400); assert.equal(h.calls.length, 1); assert.equal(h.calls[0].init.redirect, 'manual');
  assert.doesNotMatch(JSON.stringify(data), /synthetic-private|evil\.example|steal|location/);
});

test('transport errors, incomplete output, and malformed provider JSON preserve only safe errors', async () => {
  const broken = await harness({ throw: true }); assert.equal((await broken.handle(input())).status, 502);
  const incomplete = await harness({ finishReason: 'incomplete' }); assert.equal((await incomplete.handle(input())).status, 502);
  const truncatedGemini = await harness({ finishReason: 'MAX_TOKENS' }); assert.equal((await truncatedGemini.handle(input({ provider: 'gemini' }))).status, 502);
  const malformed = await harness({ respond: async () => new Response('synthetic-private-not-json') }); const response = await malformed.handle(input()); assert.equal(response.status, 502); assert.doesNotMatch(await response.text(), /synthetic-private/);
});

test('unsupported numbers fail the whole chunk and agenda numbers cannot become meeting facts', async () => {
  const h = await harness({ output: { minutesText: '本次共有 99 人出席。', resolutions: [] } });
  const response = await h.handle(input({ references: '其他會議有 99 人出席。' })); assert.equal(response.status, 502); assert.equal((await response.json()).error, 'AI_UNSUPPORTED_NUMBERS');
});

test('unverified decision quotes, old decisions, and invented outcomes are excluded with visible warning', async () => {
  const h = await harness({ output: { minutesText: '討論空間使用。\n本案一致通過。', resolutions: [{ text: '立即通過', sourceLine: 1, sourceText: SOURCES[0].sourceText }, { text: '請秘書處彙整意見，送下次會議。', sourceLine: 2, sourceText: SOURCES[1].sourceText }] } });
  const response = await h.handle(input()), data = await response.json(); assert.equal(response.status, 200); assert.equal(data.resolutions.length, 1); assert.equal(data.degraded, true); assert.equal(data.partial, true); assert.doesNotMatch(data.minutesText, /一致通過/); assert.match(data.warning, /已排除/);
  const old = await harness({ output: { minutesText: '本次討論後續安排。', resolutions: [{ text: '辦理活動。', sourceLine: 1, sourceText: '上次決議：辦理活動。' }] } });
  const oldData = await (await old.handle(input({ sources: [{ sourceLine: 1, sourceText: '上次決議：辦理活動。' }] }))).json(); assert.equal(oldData.resolutions.length, 0);
});

test('reference mode summarizes agendas independently and cannot produce current meeting decisions', async () => {
  const h = await harness({ output: { text: '參考議題為學生權益及公共空間。' } });
  const response = await h.handle(input({ mode: 'reference' })), data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.referenceSummary, '參考議題為學生權益及公共空間。'); assert.equal(data.resolutions, undefined);
  const body = JSON.parse(h.calls[0].init.body); assert.match(body.instructions, /不是本次逐字稿/); assert.deepEqual(body.text.format.schema.required, ['text']);
});

test('polish endpoint preserves numeric facts and supports all providers', async () => {
  const h = await harness({ output: { text: '請秘書處彙整意見。' } });
  const response = await h.handle({ provider: 'gemini', apiKey: 'synthetic-private-api-key', text: '請秘書處彙整意見', context: '', references: '', section: 'proposal' }, { path: '/api/ai/polish' });
  assert.equal(response.status, 200); assert.equal((await response.json()).text, '請秘書處彙整意見。');
  const bad = await harness({ output: { text: '請於 99 日完成。' } }); const rejected = await bad.handle({ provider: 'chatgpt', apiKey: 'synthetic-private-api-key', text: '請完成', context: '', references: '' }, { path: '/api/ai/polish' }); assert.equal((await rejected.json()).error, 'AI_UNSUPPORTED_NUMBERS');
});

test('client splits complete transcripts far beyond 60000 characters without losing source text or surrogate pairs', () => {
  const huge = '委員：討論公共空間。\n'.repeat(15000) + '𠀀'.repeat(20000);
  const chunks = client.splitSources(huge), flat = chunks.flat();
  assert.ok(huge.length > 60000); assert.ok(chunks.length > 1); assert.equal(flat.map(item => item.sourceText).join(''), huge.replace(/\n/g, ''));
  for (const chunk of chunks) { assert.ok(chunk.map(item => item.sourceText).join('\n').length <= 12000); assert.ok(chunk.length <= 400); for (const source of chunk) assert.doesNotMatch(source.sourceText, /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/); }
});

test('client makes no request until explicitly invoked, sends every chunk, and retains original line evidence', async () => {
  const calls = [], transcript = '委員：討論公共空間。\n'.repeat(5000) + SOURCES[1].sourceText;
  const api = client.createClient({ getSettings: () => ({ provider: 'chatgpt', apiKey: 'synthetic-client-key', model: '' }), getReferences: () => [], fetch: async (url, init) => {
    const body = JSON.parse(init.body); calls.push({ url, body });
    const source = body.sources.find(item => item.sourceText.includes('決議：'));
    return Response.json({ minutesText: '討論公共空間。', resolutions: source ? [{ text: '請秘書處彙整意見，送下次會議。', ...source }] : [], aiCompleted: true, truncated: false });
  } });
  assert.equal(calls.length, 0); const progress = [];
  const result = await api.organize({ text: transcript }, { onProgress: item => progress.push(item) });
  assert.equal(result.chunksProcessed, calls.length); assert.equal(result.aiCompleted, true); assert.equal(result.truncated, false); assert.equal(calls.flatMap(call => call.body.sources).map(item => item.sourceText).join(''), transcript.replace(/\n/g, ''));
  assert.equal(result.resolutions[0].sourceLine, 5001); assert.equal(result.resolutions[0].sourceText, SOURCES[1].sourceText); assert.equal(progress.at(-1).progress, 100);
});

test('client fully reads long agenda references before meeting summaries and never silently truncates them', async () => {
  const calls = [], agenda = '參考議題：學生公共空間改善。\n'.repeat(3000);
  const api = client.createClient({ getSettings: () => ({ provider: 'gemini', apiKey: 'synthetic-key' }), getReferences: () => [{ name: '其他議程', text: agenda }], fetch: async (url, init) => {
    const body = JSON.parse(init.body); calls.push(body);
    return body.mode === 'reference' ? Response.json({ referenceSummary: '參考議程議題為學生公共空間改善。', truncated: false }) : Response.json({ minutesText: '本次討論空間使用。', resolutions: [], aiCompleted: true, truncated: false });
  } });
  await api.organize({ text: SOURCES[0].sourceText });
  const references = calls.filter(call => call.mode === 'reference'); assert.ok(references.length > 1);
  assert.equal(references.flatMap(call => call.sources).map(item => item.sourceText).join(''), ('【參考議程：其他議程】\n' + agenda).replace(/\n/g, ''));
  assert.match(calls.at(-1).references, /公共空間改善/); assert.equal(calls.at(-1).mode, undefined);
});

test('client stops without replacing content on missing key, cancellation, or bad evidence', async () => {
  const missing = client.createClient({ getSettings: () => ({ provider: 'chatgpt', apiKey: '' }) }); await assert.rejects(missing.organize({ text: '逐字稿' }), /金鑰/);
  const controller = new AbortController(); controller.abort(); const cancelled = client.createClient({ getSettings: () => ({ provider: 'codex', apiKey: 'synthetic-key' }), getReferences: () => [], fetch: async () => { throw new Error('must not send'); } }); await assert.rejects(cancelled.organize({ text: '逐字稿' }, { signal: controller.signal }), { name: 'AbortError' });
  const invalid = client.createClient({ getSettings: () => ({ provider: 'codex', apiKey: 'synthetic-key' }), getReferences: () => [], fetch: async () => Response.json({ minutesText: '討論安排。', resolutions: [{ text: '通過', sourceLine: 1, sourceText: 'fake' }], aiCompleted: true, truncated: false }) }); await assert.rejects(invalid.organize({ text: '委員：尚未表決。' }), /來源無法核對/);
});

test('manual handoff contains all transcript and reference text but never an API key, and imports require exact evidence', () => {
  const agenda = '前次議程完整資料'.repeat(10000); client.setReferences([{ id: 'ref-1', name: '舊議程', text: agenda }]);
  const transcript = SOURCES.map(item => item.sourceText).join('\n'); const handoff = client.buildHandoff({ text: transcript, context: { meetingName: '測試會議' } });
  assert.ok(handoff.includes(agenda)); assert.ok(handoff.includes('[2] ' + SOURCES[1].sourceText)); assert.doesNotMatch(handoff, /synthetic-private-api-key/);
  const imported = client.validateImported(JSON.stringify(OUTPUT), transcript); assert.equal(imported.resolutions[0].sourceLine, 2); assert.equal(imported.truncated, false);
  assert.throws(() => client.validateImported({ minutesText: '99 人出席。', resolutions: [] }, transcript), /沒有的數字/);
  assert.throws(() => client.validateImported({ minutesText: '本案一致通過。', resolutions: [] }, transcript), /無法逐字對應來源/);
  assert.throws(() => client.validateImported({ ...OUTPUT, resolutions: [{ ...OUTPUT.resolutions[0], sourceText: 'fake' }] }, transcript), /原句或行號/);
  client.setReferences([]);
});

test('reference text extraction has no artificial file size cap and frontend source never persists API keys', async () => {
  const huge = '參考議程'.repeat(100000); assert.equal(await client.extractReference({ name: '議程.txt', size: 1000000000, text: async () => huge }), huge);
  const source = fs.readFileSync(path.join(__dirname, '../ai-services.js'), 'utf8'); assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|document\.cookie/); assert.match(source, /type="password"/); assert.match(source, /pagehide/);
});
