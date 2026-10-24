const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const modulePromise = import('../server/google-auth.mjs');
const ORIGIN = 'https://meeting.example.chatgpt.site';
const ACCOUNT = 'ntut_sc@mail.ntut.edu.tw';
const SCOPES = 'openid email https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.send';
const UPGRADED_SCOPES = 'openid email https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/gmail.metadata';

function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE google_oauth_states (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, state_hash TEXT NOT NULL UNIQUE, nonce_hash TEXT NOT NULL, verifier_ciphertext TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE google_connections (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, account TEXT NOT NULL, access_token_ciphertext TEXT NOT NULL, refresh_token_ciphertext TEXT, expires_at INTEGER NOT NULL, scopes TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'connected', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  `);
  return {
    sqlite,
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return { bind(...parameters) { return {
        async first() { return statement.get(...parameters) || null; },
        async run() { return { meta: { changes: Number(statement.run(...parameters).changes) } }; },
      }; } };
    },
  };
}

function request(path = '/', { user = 'sites-owner', cookie = '', origin, method = 'GET' } = {}) {
  const headers = {};
  if (user) { headers['oai-authenticated-user-id'] = user; headers['oai-authenticated-user-email'] = 'site-owner@example.org'; }
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  return new Request(`${ORIGIN}${path}`, { method, headers });
}

async function harness(options = {}) {
  const { createGoogleAuth } = await modulePromise;
  let time = 1780000000000;
  const DB = database();
  const calls = [];
  const logs = [];
  let refreshCount = 0;
  const env = {
    DB, GOOGLE_CLIENT_ID: 'synthetic.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'synthetic-client-secret',
    GOOGLE_REDIRECT_URI: `${ORIGIN}/`, GOOGLE_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), GOOGLE_EXPECTED_ACCOUNT: ACCOUNT,
  };
  const api = createGoogleAuth({ now: () => time, logger: entry => logs.push(entry), fetch: async (url, init = {}) => {
    calls.push({ url, init });
    if (url === 'https://oauth2.googleapis.com/token') {
      const refresh = init.body.get('grant_type') === 'refresh_token';
      if (refresh) refreshCount++;
      if (refresh && options.onRefresh) await options.onRefresh();
      if (options.throwAt === (refresh ? 'REFRESH' : 'TOKEN')) throw options.transportError || new TypeError('synthetic-secret-token-transport');
      const token = refresh ? options.refresh : options.token;
      return Response.json(token || {
        access_token: refresh ? 'synthetic-refreshed-access' : 'synthetic-access', refresh_token: 'synthetic-refresh', token_type: 'Bearer', expires_in: 3600, scope: SCOPES,
      }, { status: refresh ? options.refreshStatus || 200 : options.tokenStatus || 200 });
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      if (options.throwAt === 'PROFILE') throw options.transportError || new TypeError('synthetic-secret-profile-transport');
      return Response.json(options.profile || { email: ACCOUNT, email_verified: true }, { status: options.profileStatus || 200 });
    }
    throw new Error('Unexpected external URL');
  } });
  return {
    api, env, calls, logs, DB,
    advance(milliseconds) { time += milliseconds; },
    get refreshCount() { return refreshCount; },
    connection() { return DB.sqlite.prepare('SELECT * FROM google_connections').get(); },
    stateCount() { return DB.sqlite.prepare('SELECT count(*) AS n FROM google_oauth_states').get().n; },
    async begin(user = 'sites-owner') {
      const result = await api.handleGoogleAuth(request('/api/google/connect', { user }), env);
      assert.equal(result.status, 303);
      const target = new URL(result.headers.get('location'));
      const cookie = result.headers.get('set-cookie').split(';')[0];
      return { result, target, cookie, user, callback(extra = '') {
        return request(`/?code=synthetic-code&state=${target.searchParams.get('state')}${extra}`, { user, cookie });
      } };
    },
    async connected() {
      const flow = await this.begin();
      const result = await api.handleGoogleAuth(flow.callback(), env);
      assert.equal(new URL(result.headers.get('location')).pathname, '/meeting');
      assert.equal(new URL(result.headers.get('location')).search, '?google=connected');
      return flow;
    },
  };
}

function oauthError(response) {
  assert.equal(new URL(response.headers.get('location')).pathname, '/meeting');
  return new URL(response.headers.get('location')).searchParams.get('google_error');
}

test('status is public, no-store, unconfigured is explicit, and anonymous cannot connect', async () => {
  const h = await harness();
  let response = await h.api.handleGoogleAuth(request('/api/google/status', { user: null }), {});
  assert.equal(response.status, 200);
  assert.equal((await response.json()).configured, false);
  response = await h.api.handleGoogleAuth(request('/api/google/status', { user: null }), h.env);
  const status = await response.json();
  assert.equal(status.configured, true);
  assert.equal(status.signedIn, false);
  assert.equal(status.canSend, false);
  assert.equal(status.requiredAccount, ACCOUNT);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal((await h.api.handleGoogleAuth(request('/api/google/connect', { user: null }), h.env)).status, 401);
  assert.equal(h.stateCount(), 0);
});

test('connect uses fixed Google endpoints, offline PKCE and secure browser nonce; no secrets in redirect', async () => {
  const h = await harness();
  const flow = await h.begin();
  assert.equal(flow.target.origin + flow.target.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(flow.target.searchParams.get('access_type'), 'offline');
  assert.equal(flow.target.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(flow.target.searchParams.get('redirect_uri'), `${ORIGIN}/`);
  assert.equal(flow.target.searchParams.get('login_hint'), ACCOUNT);
  assert.match(flow.target.searchParams.get('scope'), /drive\.file/);
  assert.match(flow.target.searchParams.get('scope'), /gmail\.send/);
  assert.match(flow.target.searchParams.get('scope'), /https:\/\/www\.googleapis\.com\/auth\/drive(?:\s|$)/);
  assert.match(flow.target.searchParams.get('scope'), /https:\/\/www\.googleapis\.com\/auth\/spreadsheets/);
  assert.match(flow.target.searchParams.get('scope'), /https:\/\/www\.googleapis\.com\/auth\/gmail\.metadata/);
  assert.doesNotMatch(flow.target.searchParams.get('scope'), /gmail\.read|mail\.google\.com/);
  assert.equal(flow.target.searchParams.get('include_granted_scopes'), 'true');
  assert.match(flow.result.headers.get('set-cookie'), /__Host-.*; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600/);
  assert.doesNotMatch(flow.target.href, /synthetic-client-secret|synthetic-refresh/);
  const saved = h.DB.sqlite.prepare('SELECT * FROM google_oauth_states').get();
  assert.notEqual(saved.state_hash, flow.target.searchParams.get('state'));
  assert.match(saved.verifier_ciphertext, /^v1\./);
  assert.doesNotMatch(JSON.stringify(saved), /synthetic-client-secret/);
  assert.equal(h.calls.length, 0);
});

test('existing Drive file grants stay connected but cannot start a fixed-folder archive and send before permission upgrade', async () => {
  const h = await harness();
  await h.connected();
  const status = await (await h.api.getStatus(request(), h.env)).json();
  assert.equal(status.connected, true);
  assert.equal(status.canSend, false);
  assert.equal(status.cloudReady, false);
  assert.equal(status.registryReady, false);
  assert.equal(status.historyReady, false);
  assert.match(status.message, /更新 Google 授權.*才能歸檔及 CC 寄送/);
  const { GOOGLE_ARCHIVE_SCOPES, GOOGLE_REGISTRY_SCOPES } = await modulePromise;
  const original = h.connection();
  await assert.rejects(h.api.requireGoogleConnection(request(), h.env, { requiredScopes: GOOGLE_ARCHIVE_SCOPES }), { code: 'GOOGLE_SCOPE_UPGRADE_REQUIRED' });
  await assert.rejects(h.api.requireGoogleConnection(request(), h.env, { requiredScopes: GOOGLE_REGISTRY_SCOPES }), { code: 'GOOGLE_SCOPE_UPGRADE_REQUIRED' });
  assert.equal(h.connection().status, 'connected');
  assert.equal(h.connection().refresh_token_ciphertext, original.refresh_token_ciphertext);
  const baseline = await h.api.requireGoogleConnection(request(), h.env);
  assert.equal(baseline.driveReady, false);
  assert.equal(baseline.registryReady, false);
});

test('full Drive permission satisfies previous drive.file requirement and enables only the actually granted features', async () => {
  const scope = UPGRADED_SCOPES;
  const h = await harness({ token: { access_token: 'synthetic-full-access', refresh_token: 'synthetic-full-refresh', token_type: 'Bearer', expires_in: 3600, scope } });
  await h.connected();
  const status = await (await h.api.getStatus(request(), h.env)).json();
  assert.equal(status.connected, true);
  assert.equal(status.canSend, true);
  assert.equal(status.cloudReady, true);
  assert.equal(status.registryReady, true);
  assert.equal(status.historyReady, true);
  const { GOOGLE_REGISTRY_SCOPES } = await modulePromise;
  const context = await h.api.requireGoogleConnection(request(), h.env, { requiredScopes: GOOGLE_REGISTRY_SCOPES });
  assert.equal(context.driveReady, true);
  assert.equal(context.registryReady, true);
  assert.equal(context.historyReady, true);
});

test('Drive and Gmail send permission suffice for sending while missing registry and metadata grants only disable those features', async () => {
  const scope = 'openid email https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/gmail.send';
  const h = await harness({ token: { access_token: 'synthetic-drive-access', refresh_token: 'synthetic-drive-refresh', token_type: 'Bearer', expires_in: 3600, scope } });
  await h.connected();
  const status = await (await h.api.getStatus(request(), h.env)).json();
  assert.equal(status.connected, true);
  assert.equal(status.cloudReady, true);
  assert.equal(status.canSend, true);
  assert.equal(status.registryReady, false);
  assert.equal(status.historyReady, false);
  assert.match(status.message, /可歸檔及 CC 寄送/);
});

test('refresh preserves old authorization when new scope is missing and checks the refreshed scopes', async () => {
  const h = await harness();
  await h.connected();
  h.advance(4000000);
  const { GOOGLE_REGISTRY_SCOPES } = await modulePromise;
  await assert.rejects(h.api.requireGoogleConnection(request(), h.env, { requiredScopes: GOOGLE_REGISTRY_SCOPES }), { code: 'GOOGLE_SCOPE_UPGRADE_REQUIRED' });
  assert.equal(h.refreshCount, 1);
  assert.equal(h.connection().status, 'connected');
  assert.equal((await (await h.api.getStatus(request(), h.env)).json()).canSend, false);
});

test('root callback validates school email, encrypts tokens at rest, and verifies the PKCE exchange', async () => {
  const h = await harness();
  const flow = await h.connected();
  const tokenCall = h.calls[0];
  assert.equal(tokenCall.init.body.get('client_secret'), h.env.GOOGLE_CLIENT_SECRET);
  assert.equal(createHash('sha256').update(tokenCall.init.body.get('code_verifier')).digest('base64url'), flow.target.searchParams.get('code_challenge'));
  const saved = h.connection();
  assert.equal(saved.user_id, 'sites-owner');
  assert.equal(saved.account, ACCOUNT);
  assert.match(saved.access_token_ciphertext, /^v1\./);
  assert.match(saved.refresh_token_ciphertext, /^v1\./);
  assert.doesNotMatch(JSON.stringify(saved), /synthetic-access|synthetic-refresh/);
  assert.equal(h.stateCount(), 0);
  const access = await h.api.requireGoogleConnection(request(), h.env);
  assert.equal(access.accessToken, 'synthetic-access');
  assert.equal(access.userId, 'sites-owner');
});

test('status exposes no token or other visitor account and never refreshes', async () => {
  const h = await harness();
  await h.connected();
  h.advance(4000000);
  const calls = h.calls.length;
  const ownStatus = await (await h.api.getStatus(request(), h.env)).json();
  assert.equal(ownStatus.connected, true);
  assert.equal(ownStatus.canSend, false);
  const otherStatus = await (await h.api.getStatus(request('/', { user: 'other' }), h.env)).json();
  assert.equal(otherStatus.connected, false);
  assert.equal(otherStatus.account, '');
  assert.equal(otherStatus.canSend, false);
  assert.equal(h.calls.length, calls);
  assert.doesNotMatch(JSON.stringify(ownStatus), /synthetic-access|synthetic-refresh|ciphertext|sites-owner/);
  await assert.rejects(h.api.requireGoogleConnection(request('/', { user: 'other' }), h.env), { code: 'GOOGLE_RECONNECT_REQUIRED' });
});

for (const profile of [
  { email: 'personal@gmail.com', email_verified: true },
  { email: ACCOUNT, email_verified: false },
  { email: ACCOUNT, email_verified: 'true' },
]) test(`rejects wrong/unverified account ${JSON.stringify(profile)}`, async () => {
  const h = await harness({ profile });
  const flow = await h.begin();
  const result = await h.api.handleGoogleAuth(flow.callback(), h.env);
  assert.equal(oauthError(result), 'GOOGLE_ACCOUNT_MISMATCH');
  assert.equal(h.connection(), undefined);
  assert.match(result.headers.get('set-cookie'), /Max-Age=0/);
  assert.doesNotMatch(result.headers.get('location'), /personal|synthetic-access|synthetic-refresh/);
});

test('missing Gmail grant fails closed without persisting a partial authorization', async () => {
  const h = await harness({ token: { access_token: 'synthetic-access', refresh_token: 'synthetic-refresh', token_type: 'Bearer', expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/drive.file' } });
  const flow = await h.begin();
  assert.equal(oauthError(await h.api.handleGoogleAuth(flow.callback(), h.env)), 'GOOGLE_SCOPES_MISSING');
  assert.equal(h.connection(), undefined);
  assert.equal(h.calls.length, 1);
});

test('new authorization requires a refresh token for unattended work', async () => {
  const h = await harness({ token: { access_token: 'synthetic-access', token_type: 'Bearer', expires_in: 3600, scope: SCOPES } });
  const flow = await h.begin();
  assert.equal(oauthError(await h.api.handleGoogleAuth(flow.callback(), h.env)), 'GOOGLE_OFFLINE_REQUIRED');
  assert.equal(h.connection(), undefined);
});

for (const tamper of ['cookie-missing', 'nonce', 'state', 'user', 'expired']) test(`OAuth rejects ${tamper} before exchanging code`, async () => {
  const h = await harness();
  const flow = await h.begin();
  let cookie = flow.cookie;
  let state = flow.target.searchParams.get('state');
  let user = flow.user;
  if (tamper === 'cookie-missing') cookie = '';
  if (tamper === 'nonce') cookie = cookie.slice(0, -1) + (cookie.endsWith('a') ? 'b' : 'a');
  if (tamper === 'state') state = 'A'.repeat(43);
  if (tamper === 'user') user = 'someone-else';
  if (tamper === 'expired') h.advance(600001);
  const result = await h.api.handleGoogleAuth(request(`/?code=synthetic-code&state=${state}`, { user, cookie }), h.env);
  assert.equal(oauthError(result), 'OAUTH_STATE_INVALID');
  assert.equal(h.calls.length, 0);
  assert.equal(h.connection(), undefined);
});

test('state is single-use and callback error descriptions are never reflected', async () => {
  const h = await harness();
  const flow = await h.connected();
  const callCount = h.calls.length;
  assert.equal(oauthError(await h.api.handleGoogleAuth(flow.callback(), h.env)), 'OAUTH_STATE_INVALID');
  assert.equal(h.calls.length, callCount);
  const cancelled = await h.begin();
  const result = await h.api.handleGoogleAuth(request(`/?error=access_denied&error_description=synthetic-client-secret&state=${cancelled.target.searchParams.get('state')}`, { cookie: cancelled.cookie }), h.env);
  assert.equal(oauthError(result), 'GOOGLE_AUTH_CANCELLED');
  assert.doesNotMatch(result.headers.get('location'), /synthetic-client-secret|error_description/);
});

test('an authorization already owned by one Sites user cannot be replaced by another', async () => {
  const h = await harness();
  const first = await h.begin('sites-owner');
  const second = await h.begin('second-user');
  await h.api.handleGoogleAuth(first.callback(), h.env);
  const result = await h.api.handleGoogleAuth(second.callback(), h.env);
  assert.equal(oauthError(result), 'GOOGLE_ACCOUNT_OWNED');
  assert.equal(h.connection().user_id, 'sites-owner');
  const denied = await h.api.handleGoogleAuth(request('/api/google/connect', { user: 'second-user' }), h.env);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error, 'GOOGLE_ACCOUNT_OWNED');
});

test('reauthorizing the same owner preserves an existing refresh token when Google omits it', async () => {
  const h = await harness();
  await h.connected();
  const original = h.connection().refresh_token_ciphertext;
  const { createGoogleAuth } = await modulePromise;
  const api = createGoogleAuth({ now: () => 1780000000000, fetch: async url => Response.json(url.includes('/token') ? {
    access_token: 'new-access-without-refresh', token_type: 'Bearer', expires_in: 3600, scope: UPGRADED_SCOPES,
  } : { email: ACCOUNT, email_verified: true }) });
  const flow = await h.begin();
  const result = await api.handleGoogleAuth(flow.callback(), h.env);
  assert.equal(new URL(result.headers.get('location')).search, '?google=connected');
  assert.equal(h.connection().refresh_token_ciphertext, original);
});

test('partial permission upgrade preserves the entire existing authorization instead of replacing tokens', async () => {
  const h = await harness(); await h.connected();
  const original = h.connection();
  const flow = await h.begin(); const response = await h.api.handleGoogleAuth(flow.callback(), h.env);
  assert.equal(oauthError(response), 'GOOGLE_SCOPE_UPGRADE_REQUIRED');
  assert.deepEqual(h.connection(), original);
  assert.equal((await (await h.api.getStatus(request(), h.env)).json()).canSend, false);
});

test('expired access refreshes only on an authorized action and stores ciphertext', async () => {
  const h = await harness();
  await h.connected();
  h.advance(4000000);
  const access = await h.api.requireGoogleConnection(request(), h.env);
  assert.equal(access.accessToken, 'synthetic-refreshed-access');
  assert.equal(h.refreshCount, 1);
  const refresh = h.calls.at(-1);
  assert.equal(refresh.init.body.get('refresh_token'), 'synthetic-refresh');
  assert.equal(refresh.init.body.get('grant_type'), 'refresh_token');
  assert.equal(h.connection().status, 'connected');
  assert.doesNotMatch(JSON.stringify(h.connection()), /synthetic-refreshed-access|synthetic-refresh/);
  await h.api.requireGoogleConnection(request(), h.env);
  assert.equal(h.refreshCount, 1);
});

test('revoked refresh is actionable, stored as reauthorization required, and provider detail is redacted', async () => {
  const h = await harness({ refreshStatus: 400, refresh: { error: 'invalid_grant', error_description: 'synthetic-private-provider-detail' } });
  await h.connected();
  h.advance(4000000);
  const { errorResponse } = await modulePromise;
  let failure;
  try { await h.api.requireGoogleConnection(request(), h.env); } catch (error) { failure = error; }
  assert.equal(failure.code, 'GOOGLE_RECONNECT_REQUIRED');
  assert.equal(h.connection().status, 'reauthorize');
  const body = await errorResponse(failure).text();
  assert.doesNotMatch(body, /synthetic-private-provider-detail|synthetic-refresh/);
  const status = await (await h.api.getStatus(request(), h.env)).json();
  assert.equal(status.canSend, false);
});

test('transient refresh failure leaves authorization intact for a safe retry', async () => {
  const h = await harness({ refreshStatus: 503, refresh: { error: 'temporarily_unavailable' } });
  await h.connected();
  h.advance(4000000);
  await assert.rejects(h.api.requireGoogleConnection(request(), h.env), { code: 'GOOGLE_UNAVAILABLE' });
  assert.equal(h.connection().status, 'connected');
});

for (const response of ['valid', 'invalid-grant', 'missing-scopes']) test(`an old ${response} refresh cannot overwrite a newly completed permission upgrade`, async () => {
  let entered, release;
  const started = new Promise(resolve => { entered = resolve; });
  const pendingRefresh = new Promise(resolve => { release = resolve; });
  const options = { onRefresh: async () => { entered(); await pendingRefresh; } };
  if (response === 'invalid-grant') Object.assign(options, { refreshStatus: 400, refresh: { error: 'invalid_grant' } });
  if (response === 'missing-scopes') options.refresh = { access_token: 'old-narrow-access', token_type: 'Bearer', expires_in: 3600, scope: 'openid email' };
  const h = await harness(options);
  await h.connected(); h.advance(4000000);
  const pending = h.api.requireGoogleConnection(request(), h.env, { requiredScopes: ['https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/spreadsheets'] });
  await started;
  options.token = { access_token: 'newly-authorized-access', refresh_token: 'newly-authorized-refresh', token_type: 'Bearer', expires_in: 3600, scope: UPGRADED_SCOPES };
  const flow = await h.begin();
  assert.equal(oauthError(await h.api.handleGoogleAuth(flow.callback(), h.env)), null);
  const upgraded = h.connection();
  release();
  const result = await pending;
  assert.equal(result.accessToken, 'newly-authorized-access');
  assert.equal(result.registryReady, true);
  assert.equal(result.historyReady, true);
  assert.deepEqual(h.connection(), upgraded, 'The completed grant stays byte-for-byte unchanged.');
  assert.equal(h.refreshCount, 1);
});

test('continuous competing permission updates stop after one refresh retry without erasing the latest grant', async () => {
  let h, sequence = 0;
  const options = { onRefresh: async () => {
    sequence++;
    options.token = { access_token: 'competing-access-' + sequence, refresh_token: 'competing-refresh-' + sequence, token_type: 'Bearer', expires_in: 1, scope: UPGRADED_SCOPES };
    const flow = await h.begin();
    assert.equal(oauthError(await h.api.handleGoogleAuth(flow.callback(), h.env)), null);
  } };
  h = await harness(options); await h.connected(); h.advance(4000000);
  await assert.rejects(h.api.requireGoogleConnection(request(), h.env), { code: 'GOOGLE_REFRESH_BUSY' });
  assert.equal(h.refreshCount, 2);
  assert.equal(h.connection().status, 'connected');
  assert.equal(h.connection().scopes, UPGRADED_SCOPES);
});

test('scope loss on refresh cannot authorize a send', async () => {
  const h = await harness({ refresh: { access_token: 'new-token', token_type: 'Bearer', expires_in: 3600, scope: 'openid email' } });
  await h.connected();
  h.advance(4000000);
  await assert.rejects(h.api.requireGoogleConnection(request(), h.env), { code: 'GOOGLE_RECONNECT_REQUIRED' });
  assert.equal(h.connection().status, 'reauthorize');
});

test('AES-GCM detects encrypted token tampering or a changed encryption key', async () => {
  const h = await harness();
  await h.connected();
  h.env.GOOGLE_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
  await assert.rejects(h.api.requireGoogleConnection(request(), h.env), { code: 'GOOGLE_RECONNECT_REQUIRED' });
});

test('cross-origin writes are denied and error responses never serialize internal errors', async () => {
  const { ensureSameOrigin, errorResponse } = await modulePromise;
  assert.doesNotThrow(() => ensureSameOrigin(request('/api/meeting/dispatch', { origin: ORIGIN, method: 'POST' })));
  assert.throws(() => ensureSameOrigin(request('/api/meeting/dispatch', { origin: 'https://evil.example', method: 'POST' })), { code: 'ORIGIN_FORBIDDEN' });
  assert.throws(() => ensureSameOrigin(request('/api/meeting/dispatch', { method: 'POST' })), { code: 'ORIGIN_FORBIDDEN' });
  const response = errorResponse(new Error('synthetic-secret-error-stack'));
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /synthetic-secret-error-stack|stack/);
});

test('configuration refuses an unexpected account, an off-site redirect, or a non-root redirect', async () => {
  for (const changes of [
    { GOOGLE_EXPECTED_ACCOUNT: 'other@gmail.com' }, { GOOGLE_REDIRECT_URI: 'https://evil.example/' },
    { GOOGLE_REDIRECT_URI: `${ORIGIN}/callback` }, { GOOGLE_TOKEN_ENCRYPTION_KEY: 'invalid' },
  ]) {
    const h = await harness();
    Object.assign(h.env, changes);
    const status = await (await h.api.getStatus(request(), h.env)).json();
    assert.equal(status.configured, false);
    assert.equal((await h.api.handleGoogleAuth(request('/api/google/connect'), h.env)).status, 503);
  }
});

test('unknown routes fall through and authorization routes reject mutation methods', async () => {
  const h = await harness();
  assert.equal(await h.api.handleGoogleAuth(request('/other'), h.env), null);
  assert.equal((await h.api.handleGoogleAuth(request('/api/google/connect', { method: 'POST' }), h.env)).status, 405);
});

test('diagnostics requires a same-origin signed-in POST and makes no request for denied callers', async () => {
  const h = await harness();
  for (const [options, status] of [
    [{ method: 'GET', origin: ORIGIN }, 405],
    [{ method: 'POST', origin: ORIGIN, user: null }, 401],
    [{ method: 'POST', origin: 'https://evil.example' }, 403],
    [{ method: 'POST' }, 403],
  ]) {
    const response = await h.api.handleGoogleAuth(request('/api/google/diagnostics', options), h.env);
    assert.equal(response.status, status);
  }
  assert.equal(h.calls.length, 0);
  assert.equal(h.stateCount(), 0);
});

test('diagnostics probes only four fixed endpoints, without credentials, and never reads provider bodies', async () => {
  const { createGoogleAuth } = await modulePromise;
  const calls = [], cancelled = [];
  const api = createGoogleAuth({ fetch: async (url, init) => {
    calls.push({ url, init });
    return {
      status: url === 'https://oauth2.googleapis.com/token' ? 400 : 401,
      body: { async cancel() { cancelled.push(url); } },
      async json() { throw new Error('A provider body must not be read'); },
      async text() { throw new Error('A provider body must not be read'); },
    };
  } });
  // Diagnostics intentionally needs neither stored tokens nor configuration.
  const env = { GOOGLE_CLIENT_SECRET: 'synthetic-secret-never-send', GOOGLE_TOKEN_ENCRYPTION_KEY: 'synthetic-encryption-never-send', DIAGNOSTIC_URL: 'https://evil.example/' };
  const response = await api.handleGoogleAuth(request('/api/google/diagnostics', { method: 'POST', origin: ORIGIN }), env);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.deepEqual(calls.map(call => call.url), [
    'https://oauth2.googleapis.com/token', 'https://openidconnect.googleapis.com/v1/userinfo',
    'https://www.googleapis.com/drive/v3/about?fields=kind', 'https://gmail.googleapis.com/gmail/v1/users/me/profile',
  ]);
  assert.deepEqual(result.endpoints, ['TOKEN', 'PROFILE', 'DRIVE', 'GMAIL'].map((endpoint, index) => ({ endpoint, reachable: true, httpStatus: index ? 401 : 400, category: 'http_response' })));
  assert.equal(cancelled.length, 4);
  for (const { init } of calls) {
    assert.equal(init.redirect, 'manual');
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers?.authorization, undefined);
    assert.equal(init.headers?.cookie, undefined);
  }
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.body.toString(), 'grant_type=authorization_code');
  assert.doesNotMatch(JSON.stringify(result), /synthetic|secret|token-never|email|body/);
});

test('diagnostics distinguishes transport timeouts while redacting arbitrary exception names, messages and causes', async () => {
  const { createGoogleAuth } = await modulePromise;
  const logs = [];
  const api = createGoogleAuth({ logger: entry => logs.push(entry), fetch: async url => {
    if (url.includes('oauth2.')) throw new DOMException('synthetic-private-code-token', 'TimeoutError');
    if (url.includes('openidconnect.')) throw new TypeError('synthetic-private-authorization');
    if (url.includes('/drive/')) throw { name: 'synthetic-private-client-secret', message: 'synthetic-private-message', cause: { token: 'synthetic-private-token' } };
    return new Response(null, { status: 401 });
  } });
  const response = await api.handleGoogleAuth(request('/api/google/diagnostics', { method: 'POST', origin: ORIGIN }), {});
  const result = await response.json();
  assert.equal(result.endpoints[0].category, 'timeout');
  assert.equal(result.endpoints[1].category, 'network_or_runtime');
  assert.equal(result.endpoints[2].errorName, 'UnknownError');
  assert.equal(result.endpoints[3].reachable, true);
  assert.equal(logs.length, 3);
  assert.deepEqual(Object.keys(logs[0]).sort(), ['category', 'errorName', 'stage']);
  assert.doesNotMatch(JSON.stringify({ result, logs }), /synthetic-private/);
});

for (const stage of ['TOKEN', 'PROFILE']) test(`OAuth callback reports ${stage} transport stage without reflecting exception details`, async () => {
  const h = await harness({ throwAt: stage });
  const flow = await h.begin();
  const response = await h.api.handleGoogleAuth(flow.callback(), h.env);
  assert.equal(oauthError(response), `GOOGLE_${stage}_UNAVAILABLE`);
  assert.equal(h.connection(), undefined);
  assert.equal(h.logs[0].stage, stage);
  assert.equal(h.logs[0].errorName, 'TypeError');
  assert.doesNotMatch(response.headers.get('location') + JSON.stringify(h.logs), /synthetic-secret|code=|Bearer/);
});

test('refresh transport stage remains actionable and a logger failure cannot override safe authorization errors', async () => {
  const h = await harness({ throwAt: 'REFRESH', transportError: new DOMException('synthetic-secret-refresh', 'AbortError') });
  await h.connected();
  h.advance(4000000);
  await assert.rejects(h.api.requireGoogleConnection(request(), h.env), { code: 'GOOGLE_REFRESH_UNAVAILABLE' });
  assert.equal(h.connection().status, 'connected');
  assert.deepEqual(h.logs, [{ stage: 'REFRESH', category: 'timeout', errorName: 'AbortError' }]);
  const { createGoogleAuth } = await modulePromise;
  const api = createGoogleAuth({ logger() { throw new Error('synthetic-private-logger-error'); }, fetch: async () => { throw new Error('synthetic-private-network-error'); } });
  const response = await api.handleGoogleAuth(request('/api/google/diagnostics', { method: 'POST', origin: ORIGIN }), {});
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.endpoints.length, 4);
  assert.equal(result.endpoints.every(endpoint => endpoint.reachable === false), true);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-private/);
});

test('diagnostics records an unexpected redirect without following or revealing its location/body', async () => {
  const { createGoogleAuth } = await modulePromise;
  const calls = [];
  const api = createGoogleAuth({ fetch: async (url, init) => {
    calls.push({ url, init });
    assert.equal(init.redirect, 'manual');
    return new Response('synthetic-private-response-body', { status: 302, headers: { location: 'https://evil.example/?secret=synthetic-private-token' } });
  } });
  const response = await api.handleGoogleAuth(request('/api/google/diagnostics', { method: 'POST', origin: ORIGIN }), {});
  const result = await response.json();
  assert.equal(calls.length, 4);
  assert.equal(result.endpoints.every(endpoint => endpoint.reachable === true && endpoint.httpStatus === 302 && endpoint.category === 'unexpected_redirect'), true);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-private|evil|location|response-body/);
});

for (const stage of ['TOKEN', 'PROFILE']) test(`OAuth ${stage} redirect is refused without following or accepting redirected token data`, async () => {
  const h = await harness(stage === 'TOKEN' ? { tokenStatus: 302 } : { profileStatus: 307 });
  const flow = await h.begin();
  const response = await h.api.handleGoogleAuth(flow.callback(), h.env);
  assert.equal(oauthError(response), `GOOGLE_${stage}_REDIRECT`);
  assert.equal(h.connection(), undefined);
  assert.equal(h.calls.length, stage === 'TOKEN' ? 1 : 2);
  assert.equal(h.calls.every(call => call.init.redirect === 'manual'), true);
  assert.doesNotMatch(response.headers.get('location'), /synthetic-access|synthetic-refresh|synthetic-code/);
});

test('refresh refuses a redirect and preserves the existing authorization without forwarding its refresh token', async () => {
  const h = await harness({ refreshStatus: 303 });
  await h.connected();
  const original = h.connection().refresh_token_ciphertext;
  h.advance(4000000);
  await assert.rejects(h.api.requireGoogleConnection(request(), h.env), { code: 'GOOGLE_REFRESH_REDIRECT' });
  assert.equal(h.refreshCount, 1);
  assert.equal(h.connection().refresh_token_ciphertext, original);
  assert.equal(h.connection().status, 'connected');
  assert.equal(h.calls.at(-1).init.redirect, 'manual');
});
