// Server-only Google authorization. Sites supplies visitor identity; Google supplies
// access to the one explicitly authorized school Drive and Gmail account.
export const REQUIRED_GOOGLE_ACCOUNT = 'ntut_sc@mail.ntut.edu.tw';
export const REQUIRED_GOOGLE_SCOPES = Object.freeze([
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/gmail.send',
]);
export const GOOGLE_ARCHIVE_SCOPES = Object.freeze(['https://www.googleapis.com/auth/drive']);
export const GOOGLE_REGISTRY_SCOPES = Object.freeze([...GOOGLE_ARCHIVE_SCOPES, 'https://www.googleapis.com/auth/spreadsheets']);
export const GOOGLE_HISTORY_SCOPES = Object.freeze(['https://www.googleapis.com/auth/gmail.metadata']);
const REQUESTED_GOOGLE_SCOPES = [...new Set([...REQUIRED_GOOGLE_SCOPES, ...GOOGLE_REGISTRY_SCOPES, ...GOOGLE_HISTORY_SCOPES])];
const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const COOKIE_NAME = '__Host-meeting-google-oauth';
const STATE_LIFETIME = 10 * 60 * 1000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const responseHeaders = {
  'cache-control': 'no-store, max-age=0',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

export class AppError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
  }
}

export function errorResponse(error) {
  const safe = error instanceof AppError ? error : new AppError('SERVICE_UNAVAILABLE', '雲端服務暫時無法使用，請稍後重試。', 503);
  return Response.json({ error: safe.code, message: safe.message }, {
    status: safe.status,
    headers: responseHeaders,
  });
}

export function ensureSameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin || origin !== new URL(request.url).origin || request.headers.get('sec-fetch-site') === 'cross-site') {
    throw new AppError('ORIGIN_FORBIDDEN', '請從本網站操作雲端功能。', 403);
  }
}

function identity(request) {
  const userId = request.headers.get('oai-authenticated-user-id')?.trim();
  return userId ? { userId } : null;
}

function requireIdentity(request) {
  const user = identity(request);
  if (!user) throw new AppError('SIGN_IN_REQUIRED', '請先登入網站，再連接學校 Google 帳號。', 401);
  return user;
}

function toBase64(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) throw new Error('Invalid encoding');
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function randomSecret() {
  return toBase64(crypto.getRandomValues(new Uint8Array(32)));
}

async function digest(value) {
  return toBase64(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

function equalSafe(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let different = 0;
  for (let i = 0; i < left.length; i++) different |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return different === 0;
}

function config(request, env) {
  let keyBytes;
  let redirect;
  try {
    keyBytes = fromBase64(env.GOOGLE_TOKEN_ENCRYPTION_KEY);
    redirect = new URL(env.GOOGLE_REDIRECT_URI);
  } catch {
    throw new AppError('GOOGLE_NOT_CONFIGURED', '網站尚未完成 Google 連接設定。', 503);
  }
  const requestUrl = new URL(request.url);
  if (!env.DB?.prepare || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || keyBytes.length !== 32 ||
      redirect.protocol !== 'https:' || redirect.origin !== requestUrl.origin || redirect.pathname !== '/' ||
      redirect.search || redirect.hash || redirect.username || redirect.password ||
      (env.GOOGLE_EXPECTED_ACCOUNT && env.GOOGLE_EXPECTED_ACCOUNT.toLowerCase() !== REQUIRED_GOOGLE_ACCOUNT)) {
    throw new AppError('GOOGLE_NOT_CONFIGURED', '網站尚未完成 Google 連接設定。', 503);
  }
  return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, redirectUri: redirect.href, keyBytes };
}

async function encrypt(value, configValue, purpose) {
  const key = await crypto.subtle.importKey('raw', configValue.keyBytes, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(purpose) }, key, encoder.encode(value));
  return `v1.${toBase64(iv)}.${toBase64(encrypted)}`;
}

async function decrypt(value, configValue, purpose) {
  try {
    const [version, ivText, ciphertext, extra] = String(value || '').split('.');
    if (version !== 'v1' || !ivText || !ciphertext || extra) throw new Error('Invalid encrypted value');
    const key = await crypto.subtle.importKey('raw', configValue.keyBytes, 'AES-GCM', false, ['decrypt']);
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(ivText), additionalData: encoder.encode(purpose) }, key, fromBase64(ciphertext));
    return decoder.decode(plaintext);
  } catch {
    throw new AppError('GOOGLE_RECONNECT_REQUIRED', 'Google 授權已無法使用，請重新連接學校帳號。', 409);
  }
}

function stateCookie(request) {
  const cookies = request.headers.get('cookie') || '';
  const raw = cookies.split(';').map(part => part.trim()).find(part => part.startsWith(`${COOKIE_NAME}=`));
  if (!raw) return null;
  const [id, nonce, extra] = raw.slice(COOKIE_NAME.length + 1).split('.');
  return id && nonce && !extra && /^[A-Za-z0-9_-]{43}$/.test(id) && /^[A-Za-z0-9_-]{43}$/.test(nonce) ? { id, nonce } : null;
}

function cookie(value = '') {
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${value ? 600 : 0}`;
}

function redirect(request, parameters, clearCookie = true) {
  // The Google-registered callback stays at /; the result belongs to the
  // protected meeting tool, where the authorization notice is displayed.
  const url = new URL('/meeting', request.url);
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
  return new Response(null, { status: 303, headers: { ...responseHeaders, location: url.href, ...(clearCookie ? { 'set-cookie': cookie() } : {}) } });
}

export function hasGoogleScopes(scopes, required = REQUIRED_GOOGLE_SCOPES) {
  const granted = new Set(String(scopes || '').split(/\s+/));
  return required.every(scope => granted.has(scope) || scope === 'https://www.googleapis.com/auth/drive.file' && granted.has('https://www.googleapis.com/auth/drive'));
}

const hasScopes = hasGoogleScopes;

function validToken(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 16384 && !/[\r\n]/.test(value);
}

function expiresAt(token, now) {
  const seconds = Number(token.expires_in);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new AppError('GOOGLE_TOKEN_INVALID', 'Google 未提供有效授權期限，請重新連接。', 502);
  return now + Math.min(seconds, 86400) * 1000;
}

function transportCategory(error) {
  // Error messages, causes, request bodies and headers can contain credentials.
  // Keep only a bounded name classification in diagnostics and hosted logs.
  const names = ['AbortError', 'TimeoutError', 'TypeError', 'NetworkError', 'NotSupportedError', 'Error'];
  const errorName = names.includes(error?.name) ? error.name : 'UnknownError';
  const category = ['AbortError', 'TimeoutError'].includes(errorName) ? 'timeout' :
    errorName === 'TypeError' ? 'network_or_runtime' : errorName === 'NotSupportedError' ? 'runtime' : 'network';
  return { category, errorName };
}

// Dependencies are injectable only through this server-side factory for tests.
// No runtime environment setting can replace Google endpoints or fetch behavior.
export function createGoogleAuth({ fetch: fetchGoogle = (...args) => fetch(...args), now = () => Date.now(), logger = entry => console.warn('google_oauth_transport', entry) } = {}) {
  function logTransport(stage, error) {
    const detail = { stage, ...transportCategory(error) };
    try { logger(detail); } catch { /* Logging must never change authorization results. */ }
    return detail;
  }

  async function providerJson(url, options, stage) {
    let response;
    try {
      // Workerd supports only follow/manual despite broader Fetch documentation.
      // Manual mode keeps Google credentials from being forwarded to another URL.
      response = await fetchGoogle(url, { ...options, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    } catch (error) {
      logTransport(stage, error);
      throw new AppError(`GOOGLE_${stage}_UNAVAILABLE`, 'Google 暫時無法連接，請稍後重試。', 502);
    }
    if (response.status >= 300 && response.status < 400) {
      try { await response.body?.cancel(); } catch { /* Never follow or inspect a provider redirect. */ }
      throw new AppError(`GOOGLE_${stage}_REDIRECT`, 'Google 回傳非預期的轉址，授權已停止，請稍後重試。', 502);
    }
    let data;
    try { data = await response.json(); } catch { data = {}; }
    return { response, data };
  }

  async function diagnostics(request) {
    ensureSameOrigin(request);
    requireIdentity(request);
    // These fixed requests carry no OAuth client credentials, tokens, codes or
    // visitor identifiers. Expected HTTP 400/401 still proves an HTTP response.
    const probes = [
      { endpoint: 'TOKEN', url: TOKEN_URL, options: { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code' }) } },
      { endpoint: 'PROFILE', url: USERINFO_URL, options: { method: 'GET' } },
      { endpoint: 'DRIVE', url: 'https://www.googleapis.com/drive/v3/about?fields=kind', options: { method: 'GET' } },
      { endpoint: 'GMAIL', url: 'https://gmail.googleapis.com/gmail/v1/users/me/profile', options: { method: 'GET' } },
    ];
    const endpoints = await Promise.all(probes.map(async probe => {
      try {
        const response = await fetchGoogle(probe.url, { ...probe.options, redirect: 'manual', signal: AbortSignal.timeout(20000) });
        // Do not read or return provider response bodies. Release unused streams.
        try { await response.body?.cancel(); } catch { /* A completed HTTP response remains diagnostic evidence. */ }
        return { endpoint: probe.endpoint, reachable: true, httpStatus: response.status, category: response.status >= 300 && response.status < 400 ? 'unexpected_redirect' : 'http_response' };
      } catch (error) {
        return { endpoint: probe.endpoint, reachable: false, httpStatus: null, ...logTransport(probe.endpoint, error) };
      }
    }));
    return Response.json({ ok: true, endpoints }, { headers: responseHeaders });
  }

  async function getStatus(request, env) {
    const user = identity(request);
    const result = {
      configured: false, signedIn: !!user, connected: false, account: '', requiredAccount: REQUIRED_GOOGLE_ACCOUNT,
      canSend: false, cloudReady: false, registryReady: false, historyReady: false, signInUrl: '/signin-with-chatgpt?return_to=/', connectUrl: '/api/google/connect',
      message: '網站尚未完成 Google 連接設定。',
    };
    try { config(request, env); } catch { return Response.json(result, { headers: responseHeaders }); }
    result.configured = true;
    if (!user) {
      result.message = '請先登入網站，再連接學校 Google 帳號。';
      return Response.json(result, { headers: responseHeaders });
    }
    const stored = await env.DB.prepare('SELECT * FROM google_connections WHERE id = ? AND user_id = ?').bind('school', user.userId).first();
    if (stored?.account === REQUIRED_GOOGLE_ACCOUNT) {
      result.account = stored.account;
      result.connected = stored.status === 'connected' && hasScopes(stored.scopes) &&
        (stored.expires_at > now() + 60000 || !!stored.refresh_token_ciphertext);
      result.cloudReady = result.connected && hasGoogleScopes(stored.scopes, GOOGLE_ARCHIVE_SCOPES);
      // The fixed archive folder and PDF conversion require full Drive access;
      // a retained older grant remains connected but cannot start a new send.
      result.canSend = result.connected && result.cloudReady;
      result.registryReady = result.connected && hasGoogleScopes(stored.scopes, GOOGLE_REGISTRY_SCOPES);
      result.historyReady = result.connected && hasGoogleScopes(stored.scopes, GOOGLE_HISTORY_SCOPES);
      result.message = !result.connected ? 'Google 授權已失效，請重新連接學校帳號。' : !result.cloudReady ? '學校帳號已連接；請先更新 Google 授權，取得指定資料夾權限後才能歸檔及 CC 寄送。' : result.registryReady && result.historyReady ? '學校帳號已連接，可歸檔、CC 寄送、登記字號及補查舊寄件名單。' : '學校帳號已連接，可歸檔及 CC 寄送；登記字號及補查舊寄件名單前，請更新試算表及 Gmail 郵件標頭權限。';
    } else {
      result.message = '請連接 ntut_sc@mail.ntut.edu.tw，完成雲端歸檔與 CC 寄送授權。';
    }
    return Response.json(result, { headers: responseHeaders });
  }

  async function connect(request, env) {
    const user = requireIdentity(request);
    const settings = config(request, env);
    const existing = await env.DB.prepare('SELECT * FROM google_connections WHERE id = ?').bind('school').first();
    if (existing && existing.user_id !== user.userId) throw new AppError('GOOGLE_ACCOUNT_OWNED', '此學校帳號已由管理者連接，請使用原登入身分操作。', 403);
    const id = randomSecret();
    const state = randomSecret();
    const nonce = randomSecret();
    const verifier = randomSecret();
    const time = now();
    await env.DB.prepare('DELETE FROM google_oauth_states WHERE expires_at < ?').bind(time).run();
    await env.DB.prepare('INSERT INTO google_oauth_states (id, user_id, state_hash, nonce_hash, verifier_ciphertext, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, user.userId, await digest(state), await digest(nonce), await encrypt(verifier, settings, `google-pkce:${id}`), time + STATE_LIFETIME, time).run();
    const target = new URL(AUTHORIZE_URL);
    target.search = new URLSearchParams({
      client_id: settings.clientId, redirect_uri: settings.redirectUri, response_type: 'code',
      scope: ['openid', 'email', ...REQUESTED_GOOGLE_SCOPES].join(' '), state, access_type: 'offline', include_granted_scopes: 'true',
      prompt: 'consent select_account', login_hint: REQUIRED_GOOGLE_ACCOUNT,
      code_challenge: await digest(verifier), code_challenge_method: 'S256',
    }).toString();
    return new Response(null, { status: 303, headers: { ...responseHeaders, location: target.href, 'set-cookie': cookie(`${id}.${nonce}`) } });
  }

  async function callback(request, env) {
    try {
      const user = requireIdentity(request);
      const settings = config(request, env);
      const url = new URL(request.url);
      const state = url.searchParams.get('state');
      const browser = stateCookie(request);
      if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state) || !browser) throw new AppError('OAUTH_STATE_INVALID', '授權驗證已失效，請重新連接。', 400);
      const saved = await env.DB.prepare('SELECT * FROM google_oauth_states WHERE id = ?').bind(browser.id).first();
      if (!saved || saved.user_id !== user.userId || saved.expires_at <= now() ||
          !equalSafe(saved.state_hash, await digest(state)) || !equalSafe(saved.nonce_hash, await digest(browser.nonce))) {
        throw new AppError('OAUTH_STATE_INVALID', '授權驗證已失效，請重新連接。', 400);
      }
      const consumed = await env.DB.prepare('DELETE FROM google_oauth_states WHERE id = ? AND user_id = ? AND state_hash = ? AND expires_at > ? RETURNING *')
        .bind(browser.id, user.userId, saved.state_hash, now()).first();
      if (!consumed) throw new AppError('OAUTH_STATE_INVALID', '授權驗證已使用，請重新連接。', 400);
      if (url.searchParams.has('error')) throw new AppError('GOOGLE_AUTH_CANCELLED', 'Google 授權未完成，請重新連接。', 400);
      const code = url.searchParams.get('code');
      if (!code || code.length > 8192) throw new AppError('OAUTH_CODE_INVALID', 'Google 授權碼無效，請重新連接。', 400);
      const verifier = await decrypt(consumed.verifier_ciphertext, settings, `google-pkce:${consumed.id}`);
      const exchanged = await providerJson(TOKEN_URL, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: settings.clientId, client_secret: settings.clientSecret, code, grant_type: 'authorization_code', redirect_uri: settings.redirectUri, code_verifier: verifier }),
      }, 'TOKEN');
      const token = exchanged.data;
      if (!exchanged.response.ok || !validToken(token.access_token) || String(token.token_type).toLowerCase() !== 'bearer') {
        throw new AppError('GOOGLE_TOKEN_INVALID', 'Google 授權交換未成功，請重新連接。', 502);
      }
      if (!hasScopes(token.scope)) throw new AppError('GOOGLE_SCOPES_MISSING', '請同意 Google Drive 檔案與 Gmail 寄送權限。', 403);
      const profile = await providerJson(USERINFO_URL, { headers: { authorization: `Bearer ${token.access_token}` } }, 'PROFILE');
      if (!profile.response.ok || profile.data.email_verified !== true || String(profile.data.email || '').toLowerCase() !== REQUIRED_GOOGLE_ACCOUNT) {
        throw new AppError('GOOGLE_ACCOUNT_MISMATCH', '請使用 ntut_sc@mail.ntut.edu.tw 完成授權。', 403);
      }
      const existing = await env.DB.prepare('SELECT * FROM google_connections WHERE id = ?').bind('school').first();
      if (existing && existing.user_id !== user.userId) throw new AppError('GOOGLE_ACCOUNT_OWNED', '此學校帳號已由管理者連接，請使用原登入身分操作。', 403);
      if (existing && !hasGoogleScopes(token.scope, REQUESTED_GOOGLE_SCOPES)) throw new AppError('GOOGLE_SCOPE_UPGRADE_REQUIRED', '新增權限尚未完整同意，已保留原本連線。請重新連接並同意 Drive、試算表及 Gmail 郵件標頭權限。', 409);
      const refresh = validToken(token.refresh_token) ? await encrypt(token.refresh_token, settings, `google-refresh:${user.userId}`) : existing?.refresh_token_ciphertext;
      if (!refresh) throw new AppError('GOOGLE_OFFLINE_REQUIRED', 'Google 未提供持續授權，請重新連接並同意權限。', 409);
      const time = now();
      const savedConnection = await env.DB.prepare('INSERT INTO google_connections (id, user_id, account, access_token_ciphertext, refresh_token_ciphertext, expires_at, scopes, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET account = excluded.account, access_token_ciphertext = excluded.access_token_ciphertext, refresh_token_ciphertext = excluded.refresh_token_ciphertext, expires_at = excluded.expires_at, scopes = excluded.scopes, status = excluded.status, updated_at = excluded.updated_at WHERE google_connections.user_id = excluded.user_id RETURNING user_id')
        .bind('school', user.userId, REQUIRED_GOOGLE_ACCOUNT, await encrypt(token.access_token, settings, `google-access:${user.userId}`), refresh, expiresAt(token, time), token.scope, 'connected', existing?.created_at || time, time).first();
      if (!savedConnection || savedConnection.user_id !== user.userId) throw new AppError('GOOGLE_ACCOUNT_OWNED', '此學校帳號已由管理者連接，請使用原登入身分操作。', 403);
      return redirect(request, { google: 'connected' });
    } catch (error) {
      const code = error instanceof AppError ? error.code : 'SERVICE_UNAVAILABLE';
      return redirect(request, { google: 'error', google_error: code });
    }
  }

  async function requireGoogleConnection(request, env, { requiredScopes = [] } = {}, refreshRetry = 0) {
    const user = requireIdentity(request);
    const settings = config(request, env);
    let connection = await env.DB.prepare('SELECT * FROM google_connections WHERE id = ? AND user_id = ?').bind('school', user.userId).first();
    if (!connection || connection.account !== REQUIRED_GOOGLE_ACCOUNT || connection.status !== 'connected' || !hasScopes(connection.scopes)) {
      throw new AppError('GOOGLE_RECONNECT_REQUIRED', '請先連接 ntut_sc@mail.ntut.edu.tw，並同意雲端歸檔及寄送權限。', 409);
    }
    if (connection.expires_at > now() + 60000) {
      if (!hasGoogleScopes(connection.scopes, requiredScopes)) throw new AppError('GOOGLE_SCOPE_UPGRADE_REQUIRED', '請重新連接學校 Google 帳號，同意指定資料夾及試算表權限後再試。', 409);
      return { userId: user.userId, account: connection.account, accessToken: await decrypt(connection.access_token_ciphertext, settings, `google-access:${user.userId}`), connection, driveReady: hasGoogleScopes(connection.scopes, GOOGLE_ARCHIVE_SCOPES), registryReady: hasGoogleScopes(connection.scopes, GOOGLE_REGISTRY_SCOPES), historyReady: hasGoogleScopes(connection.scopes, GOOGLE_HISTORY_SCOPES) };
    }
    if (!connection.refresh_token_ciphertext) throw new AppError('GOOGLE_RECONNECT_REQUIRED', 'Google 授權已過期，請重新連接學校帳號。', 409);
    // An earlier refresh must not replace a grant that another request or a
    // completed consent flow has already renewed. Ciphertext changes on every
    // stored token, including two grants saved in the same millisecond.
    const retryNewerConnection = () => {
      if (refreshRetry >= 1) throw new AppError('GOOGLE_REFRESH_BUSY', 'Google 授權正在由另一個視窗更新，請稍後重試。', 409);
      return requireGoogleConnection(request, env, { requiredScopes }, refreshRetry + 1);
    };
    const markReauthorization = () => env.DB.prepare('UPDATE google_connections SET status = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = ? AND access_token_ciphertext = ?')
      .bind('reauthorize', now(), 'school', user.userId, 'connected', connection.access_token_ciphertext).run();
    const changed = result => Number(result?.meta?.changes ?? result?.changes ?? 0) > 0;
    const refreshToken = await decrypt(connection.refresh_token_ciphertext, settings, `google-refresh:${user.userId}`);
    const refreshed = await providerJson(TOKEN_URL, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: settings.clientId, client_secret: settings.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
    }, 'REFRESH');
    if (!refreshed.response.ok) {
      if (['invalid_grant', 'invalid_client', 'unauthorized_client'].includes(refreshed.data.error) || refreshed.response.status === 401) {
        if (!changed(await markReauthorization())) return retryNewerConnection();
        throw new AppError('GOOGLE_RECONNECT_REQUIRED', 'Google 授權已失效，請重新連接學校帳號。', 409);
      }
      throw new AppError('GOOGLE_UNAVAILABLE', 'Google 暫時無法更新授權，請稍後重試。', 502);
    }
    const token = refreshed.data;
    const scopes = token.scope || connection.scopes;
    if (!validToken(token.access_token) || String(token.token_type).toLowerCase() !== 'bearer' || !hasScopes(scopes)) {
      if (!changed(await markReauthorization())) return retryNewerConnection();
      throw new AppError('GOOGLE_RECONNECT_REQUIRED', 'Google 授權權限不完整，請重新連接學校帳號。', 409);
    }
    const time = now();
    const accessCiphertext = await encrypt(token.access_token, settings, `google-access:${user.userId}`);
    const refreshCiphertext = validToken(token.refresh_token) ? await encrypt(token.refresh_token, settings, `google-refresh:${user.userId}`) : connection.refresh_token_ciphertext;
    const expiry = expiresAt(token, time);
    const stored = await env.DB.prepare('UPDATE google_connections SET access_token_ciphertext = ?, refresh_token_ciphertext = ?, expires_at = ?, scopes = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = ? AND access_token_ciphertext = ?')
      .bind(accessCiphertext, refreshCiphertext, expiry, scopes, time, 'school', user.userId, 'connected', connection.access_token_ciphertext).run();
    if (!changed(stored)) return retryNewerConnection();
    connection = { ...connection, access_token_ciphertext: accessCiphertext, refresh_token_ciphertext: refreshCiphertext, expires_at: expiry, scopes, updated_at: time };
    if (!hasGoogleScopes(scopes, requiredScopes)) throw new AppError('GOOGLE_SCOPE_UPGRADE_REQUIRED', '請重新連接學校 Google 帳號，同意指定資料夾及試算表權限後再試。', 409);
    return { userId: user.userId, account: connection.account, accessToken: token.access_token, connection, driveReady: hasGoogleScopes(scopes, GOOGLE_ARCHIVE_SCOPES), registryReady: hasGoogleScopes(scopes, GOOGLE_REGISTRY_SCOPES), historyReady: hasGoogleScopes(scopes, GOOGLE_HISTORY_SCOPES) };
  }

  async function handleGoogleAuth(request, env) {
    const url = new URL(request.url);
    const isRootCallback = url.pathname === '/' && url.searchParams.has('state') && (url.searchParams.has('code') || url.searchParams.has('error'));
    if (!['/api/google/status', '/api/google/connect', '/api/google/callback', '/api/google/diagnostics'].includes(url.pathname) && !isRootCallback) return null;
    if (url.pathname === '/api/google/diagnostics') {
      if (request.method !== 'POST') return errorResponse(new AppError('METHOD_NOT_ALLOWED', '此操作僅接受 POST。', 405));
      try { return await diagnostics(request); } catch (error) { return errorResponse(error); }
    }
    if (request.method !== 'GET') return errorResponse(new AppError('METHOD_NOT_ALLOWED', '此操作僅接受 GET。', 405));
    try {
      if (url.pathname === '/api/google/status') return await getStatus(request, env);
      if (url.pathname === '/api/google/connect') return await connect(request, env);
      return await callback(request, env);
    } catch (error) {
      return errorResponse(error);
    }
  }

  return { handleGoogleAuth, requireGoogleConnection, getStatus };
}

const defaultAuth = createGoogleAuth();
export const handleGoogleAuth = defaultAuth.handleGoogleAuth;
export const requireGoogleConnection = defaultAuth.requireGoogleConnection;
