// Sites validates these identity headers before dispatching a production request.
export function configuredEmails(value) {
  try { const list = JSON.parse(value || '[]'); return Array.isArray(list) ? list.filter(x => typeof x === 'string').map(x => x.trim().toLowerCase()).filter(x => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)) : []; } catch { return []; }
}

export function workspaceAdmins(env) { return configuredEmails(env.WORKSPACE_ADMIN_EMAILS); }

export async function workspaceAccess(request, env) {
  const id = request.headers.get('oai-authenticated-user-id');
  const email = request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
  if (!id || !email) return { signedIn: false, allowed: false, approval: false, admin: false };
  const ownerAdmin = workspaceAdmins(env).includes(email);
  if (!env.DB) return { signedIn: true, allowed: ownerAdmin, approval: ownerAdmin, admin: ownerAdmin };
  const row = await env.DB.prepare('SELECT data FROM workspace WHERE id=?').bind('council').first();
  const workspace = row ? JSON.parse(row.data) : null;
  const member = workspace?.members?.find(m => m.id === id && m.active === true);
  const invited = workspace?.invitations?.some(m => m.email?.toLowerCase() === email && !m.used);
  return { signedIn: true, allowed: ownerAdmin || !!member, approval: ownerAdmin || !!member || !!invited, admin: ownerAdmin || !!member?.roles?.includes('admin') };
}

// Assets that contain the generator, staff roster, or internal document templates
// must go through the Worker as well as their HTML entry points.
export const privateAssets = new Set([
  'index.html', 'app.js', 'core.js', 'documents.js', 'document-paragraphs.js',
  'speech.js', 'speech-worker.js', 'stamps.js', 'template-rules.js',
  'template-reference.js', 'native-docx.js', 'materials.js', 'delivery.js',
  'cloud-delivery.js', 'personnel-data.js', 'personnel.js', 'personnel-import.js',
  'cloud-sources.js', 'form-choices.js', 'regulations-data.js', 'ai-polish.js',
  'ai-polish-worker.js', 'council-bridge.js', 'workspace-tools.js', 'ai-services.js',
  'pdf-fonts.js', 'scheduled-delivery.js', 'council-meeting-bridge.js', 'meeting-form.js',
]);

export function privateArea(pathname) {
  // Decode to prevent /%70ersonnel-data.js from escaping the gate.
  let path=pathname;
  try { for(let n=0;n<4;n++){const decoded=decodeURIComponent(path);if(decoded===path)break;path=decoded;} } catch { return 'meeting'; }
  const parts=[];for(const part of path.replace(/\\/g,'/').split('/')){if(part==='..')parts.pop();else if(part&&part!=='.')parts.push(part);}path='/'+parts.join('/');
  if (path === '/meeting' || path === '/index.html' || path.startsWith('/api/meeting-assets/') || path.startsWith('/api/google/') || path.startsWith('/api/ai/') || path.startsWith('/templates/') || privateAssets.has(path.slice(1))) return 'meeting';
  if (path === '/approval' || path.startsWith('/approval/') || path === '/api/council' || path === '/api/attachment') return 'approval';
  if (path === '/archive' || path === '/archive/') return 'council-records';
  if (path === '/council-meetings' || path.startsWith('/council-meetings/')) return 'council-records';
  return null;
}

export function deniedResponse(request, access) {
  // Release an upload that is rejected before its body is read. In particular,
  // a denied multipart request must not leave a live upstream body stream.
  if (request.body && !request.body.locked) void request.body.cancel().catch(() => {});
  const path = new URL(request.url).pathname;
  const status = access.signedIn ? 403 : 401;
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
  if (path.startsWith('/api/') || /\.[a-z0-9]+$/i.test(path)) return Response.json({ error: access.signedIn ? '此帳號尚未取得議會內部功能權限。' : '請先登入議會帳號。' }, { status, headers });
  const returnTo = encodeURIComponent(path);
  const message = access.signedIn ? '此帳號尚未取得議會內部功能權限，請聯絡管理員。' : '登入後，系統會核對議會成員名單。';
  return new Response(`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>議會成員專用</title><style>body{font:16px/1.8 system-ui;background:#f5f6f1;color:#233d35;margin:0;padding:12vh 24px}main{max-width:560px;margin:auto;padding:36px;background:white;border:1px solid #dce3d8;border-radius:16px}a{display:inline-block;margin:12px 16px 0 0;color:#235342}</style><main><p>NTUT COUNCIL</p><h1>議會成員專用</h1><p>${message}</p><a href="/signin-with-chatgpt?return_to=${returnTo}" target="_top">登入議會帳號</a><a href="/">返回工作台入口</a></main></html>`, { status, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
}
