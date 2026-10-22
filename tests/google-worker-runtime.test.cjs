const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Miniflare, createFetchMock } = require('miniflare');

test('Google diagnostics reaches fixed provider endpoints in the actual Worker runtime', async () => {
  const outbound = createFetchMock();
  outbound.disableNetConnect();
  outbound.get('https://oauth2.googleapis.com').intercept({ path: '/token', method: 'POST' }).reply(400, '{}');
  outbound.get('https://openidconnect.googleapis.com').intercept({ path: '/v1/userinfo', method: 'GET' }).reply(401, '{}');
  outbound.get('https://www.googleapis.com').intercept({ path: '/drive/v3/about?fields=kind', method: 'GET' }).reply(401, '{}');
  outbound.get('https://gmail.googleapis.com').intercept({ path: '/gmail/v1/users/me/profile', method: 'GET' }).reply(401, '{}');
  const source = fs.readFileSync(path.join(__dirname, '../server/google-auth.mjs'), 'utf8');
  const runtime = new Miniflare({
    compatibilityDate: '2026-05-15', compatibilityFlags: ['nodejs_compat'], fetchMock: outbound,
    modules: [
      { type: 'ESModule', path: path.join(__dirname, 'runtime-entry.mjs'), contents: "import { handleGoogleAuth } from './runtime-auth.mjs'; export default { fetch(request) { return handleGoogleAuth(request, {}); } };" },
      { type: 'ESModule', path: path.join(__dirname, 'runtime-auth.mjs'), contents: source },
    ],
  });
  try {
    const response = await runtime.dispatchFetch('https://meeting.example.chatgpt.site/api/google/diagnostics', {
      method: 'POST', headers: { origin: 'https://meeting.example.chatgpt.site', 'oai-authenticated-user-id': 'synthetic-local-identity' },
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.endpoints.map(({ endpoint, reachable, httpStatus }) => ({ endpoint, reachable, httpStatus })), [
      { endpoint: 'TOKEN', reachable: true, httpStatus: 400 },
      { endpoint: 'PROFILE', reachable: true, httpStatus: 401 },
      { endpoint: 'DRIVE', reachable: true, httpStatus: 401 },
      { endpoint: 'GMAIL', reachable: true, httpStatus: 401 },
    ]);
    outbound.assertNoPendingInterceptors();
  } finally { await runtime.dispose(); await outbound.close(); }
});
