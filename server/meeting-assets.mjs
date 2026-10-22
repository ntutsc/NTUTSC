import assets from '../build/generated-private-assets.mjs';

// The private bytes are bundled into the Worker and never copied into the CDN
// directory. Callers must authorize the request before calling this function.
export function meetingAssetResponse(request, name) {
  const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
  if (!['GET','HEAD'].includes(request.method)) return new Response('Method not allowed',{status:405,headers:{...headers,Allow:'GET, HEAD'}});
  try { name=decodeURIComponent(name); } catch { return new Response('Not found',{status:404,headers}); }
  if (!Object.hasOwn(assets,name)) return new Response('Not found',{status:404,headers});
  const item=assets[name];
  if(item.publicURL) return new Response(null,{status:302,headers:{...headers,Location:new URL(item.publicURL,request.url).href}});
  const body=item.encoding==='base64'?Uint8Array.from(atob(item.content),c=>c.charCodeAt(0)):item.content;
  return new Response(request.method==='HEAD'?null:body,{headers:{...headers,'Content-Type':item.mime}});
}
