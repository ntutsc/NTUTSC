import handler from "vinext/server/fetch-handler";
import { runWithConnectorBinding } from "../lib/connector-context";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";
import studioHTML from "../index.html?raw";
import { handleGoogleAuth, errorResponse } from "../server/google-auth.mjs";
import { handleGoogleDispatch } from "../server/google-dispatch.mjs";
import { handleGooglePdf } from "../server/google-pdf.mjs";
import { handleMeetingRegistry } from "../server/meeting-registry.mjs";
import { handleCloudPersonnel } from "../server/cloud-personnel.mjs";
import { handleAIServices } from "../server/ai-services.mjs";
import { privateArea, workspaceAccess, deniedResponse } from "../server/workspace-access.mjs";
import { meetingAssetResponse } from "../server/meeting-assets.mjs";
import {driveArchive} from "../server/drive-archive.mjs";
import {scheduledMail} from "../server/scheduled-mail.mjs";
import {handleScheduleMcp} from "../server/schedule-mcp.mjs";
import {councilMeetings} from "../server/council-meetings.mjs";

export default {
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    const url = new URL(request.url);
    if(url.pathname==='/mcp')return handleScheduleMcp(request,env);
    if(url.pathname==='/api/council-meeting-files'||url.pathname==='/api/council-meetings'||url.pathname.startsWith('/api/council-meetings/'))return councilMeetings.handle(request,env);
    const googleCallback = url.pathname === '/' && (url.searchParams.has('code') || url.searchParams.has('error')) && url.searchParams.has('state');
    const area = googleCallback ? 'meeting' : privateArea(url.pathname);
    if (area) {
      try {
        const access = await workspaceAccess(request, env);
        if (!(area === 'approval' ? access.approval : access.allowed)) return deniedResponse(request, access);
      } catch { return Response.json({error:'權限檢查暫時無法完成，請稍後重試。'}, {status:503,headers:{'Cache-Control':'private, no-store'}}); }
    }
    if (url.pathname.startsWith('/api/meeting-assets/')) return meetingAssetResponse(request,url.pathname.slice('/api/meeting-assets/'.length));
    // Google returns to the registered root URL. Its callback must reach the
    // OAuth handler after membership checks instead of the private asset lookup.
    if (!googleCallback && area === 'meeting' && !url.pathname.startsWith('/api/') && url.pathname !== '/meeting' && url.pathname !== '/meeting/' && url.pathname !== '/index.html') return meetingAssetResponse(request,url.pathname.slice(1));
    if (googleCallback || url.pathname === '/meeting' || url.pathname === '/meeting/' || url.pathname === '/index.html' || url.pathname.startsWith('/api/google/') || url.pathname.startsWith('/api/ai/')) {
      return (async () => {
        try {
          if (googleCallback) {
            return await handleGoogleAuth(request, env);
          }
          if (url.pathname === '/meeting/' ) return Response.redirect(new URL('/meeting', request.url), 302);
          if (url.pathname === '/meeting' || url.pathname === '/index.html') {
            if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
            return new Response(request.method === 'HEAD' ? null : studioHTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' } });
          }
          const response = url.pathname==='/api/google/workspace-archive' ? await driveArchive(request,env) : url.pathname==='/api/google/schedules' ? await scheduledMail.handle(request,env) : url.pathname.startsWith('/api/ai/') ? await handleAIServices(request) :
            url.pathname.startsWith('/api/google/dispatch') || url.pathname === '/api/google/history' ? await handleGoogleDispatch(request, env) :
            url.pathname === '/api/google/pdf' ? await handleGooglePdf(request, env) :
            url.pathname.startsWith('/api/google/registry/') ? await handleMeetingRegistry(request, env) :
            url.pathname === '/api/google/personnel' ? await handleCloudPersonnel(request, env) : await handleGoogleAuth(request, env);
          return response || Response.json({ error: 'NOT_FOUND', message: '找不到此雲端操作。' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
        } catch (error) { return errorResponse(error); }
      })();
    }
    // Serve assets only after the checks above. Production uses run_worker_first.
    if (env.ASSETS && /\.[a-z0-9]+$/i.test(url.pathname) && !url.pathname.startsWith('/api/')) {
      const response = await env.ASSETS.fetch(request);
      if (area && response.ok) { const headers = new Headers(response.headers); headers.set('Cache-Control', 'private, no-store'); return new Response(response.body,{status:response.status,headers}); }
      return response;
    }
    let binding = ctx.props?.CONNECTORS;
    // Local preview emulates the same request-scoped capability. This branch and
    // the auxiliary service binding are absent from production builds.
    if (import.meta.env.DEV && !binding && env.CONNECTORS) {
      const preview = env.CONNECTORS;
      const expiresAt = Date.now() + 60_000;
      binding = {
        async getContext() {
          if (Date.now() >= expiresAt) return { status: "request_context_expired" };
          return preview.getContext?.() ?? { status: "binding_unavailable" };
        },
        async invoke(connectorId, actionName, args) {
          if (Date.now() >= expiresAt) {
            return { status: "request_context_expired", message: "This request has expired. Please try again." };
          }
          return preview.invoke(connectorId, actionName, args);
        },
      };
    }
    return runWithConnectorBinding(binding, () => handler.fetch(request, env, ctx));
  },
};
