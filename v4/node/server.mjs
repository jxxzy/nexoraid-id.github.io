import http from 'node:http';
import {readFile, realpath, stat} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {openSqliteBinding} from './sqlite-binding.mjs';
import {membershipBridgeFetch} from './membership-bridge.mjs';
import {readReleaseSha} from './release.mjs';

const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.json':'application/json','.webmanifest':'application/manifest+json',
  '.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg',
  '.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8'};

export function assetBinding(directory) {
  const root = path.resolve(directory);
  return {async fetch(request) {
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405});
    try {
      const pathname = decodeURIComponent(new URL(request.url).pathname);
      if (pathname.includes('\\') || pathname.includes('\0')) throw Error('Invalid path');
      const candidate = path.resolve(root, '.' + pathname);
      if (!candidate.startsWith(root + path.sep)) throw Error('Outside assets');
      const resolved = await realpath(candidate);
      const realRoot = await realpath(root);
      if (!resolved.startsWith(realRoot + path.sep)) throw Error('Outside assets');
      const info = await stat(resolved);
      const type = types[path.extname(resolved).toLowerCase()];
      if (!info.isFile() || !type) throw Error('Not an asset');
      const headers = {'content-type':type,'content-length':String(info.size),
        'x-content-type-options':'nosniff','cache-control':'no-cache'};
      return new Response(request.method === 'HEAD' ? null : await readFile(resolved),{headers});
    } catch { return new Response('Not found',{status:404}); }
  }};
}

export function createLimiter(limit, period = 60000, maxKeys = 20000) {
  const entries = new Map();
  return {async limit({key}) {
    const now = Date.now();
    let entry = entries.get(key);
    if (!entry || entry.until <= now) {
      if (!entry && entries.size >= maxKeys) {
        for (const [k,v] of entries) if (v.until <= now) entries.delete(k);
        if (entries.size >= maxKeys) return {success:false};
      }
      entry = {until:now+period,count:0}; entries.set(key,entry);
    }
    return {success:++entry.count <= limit};
  }};
}

// Listen on loopback behind a TLS reverse proxy. That proxy must overwrite
// X-Real-IP; never expose this listener directly to the internet.
export function makeServer(worker, env, {maxBody = 8*1024*1024} = {}) {
  // A browser can issue overlapping navigations to the same one-use OAuth
  // callback. Exchange the code once for identical, cookie-bound requests.
  const callbacks=new Map(), recentCodes=new Map();
  async function fetchWorker(request,context) {
    const url=new URL(request.url);
    if(request.method!=='GET'||url.pathname!=='/api/auth/callback')
      return worker.fetch(request,env,context);
    const purpose=[request.headers.get('purpose'),request.headers.get('sec-purpose'),
      request.headers.get('x-purpose'),request.headers.get('x-moz')].filter(Boolean).join(' ');
    if(/\b(prefetch|prerender|preview)\b/i.test(purpose))
      return new Response(null,{status:204,headers:{'cache-control':'no-store'}});
    const state=url.searchParams.get('state'),code=url.searchParams.get('code');
    const cookies=request.headers.get('cookie')||'';
    // Only coalesce requests already carrying the matching flow cookie.
    // The worker still validates state, PKCE and the provider response.
    if(!state||!code||!/^[a-f0-9-]{72}$/.test(state)||
       !cookies.split(';').some(c=>c.trim().startsWith('nexo_flow_'+state+'=')))
      return worker.fetch(request,env,context);
    const key=createHash('sha256').update(request.url).update('\0').update(cookies).digest('hex');
    // Keep only short-lived fingerprints for diagnosing repeated callbacks.
    // Never log the fingerprint, URL, code, cookie or token.
    const codeKey=createHash('sha256').update(code).digest('hex'), now=Date.now();
    const previous=recentCodes.get(codeKey);
    if(!previous||now-previous.at>=120000){
      if(recentCodes.size>=1024)for(const [k,v] of recentCodes)if(now-v.at>=120000)recentCodes.delete(k);
      if(recentCodes.size<1024||previous)recentCodes.set(codeKey,{at:now,reported:false});
    }else if(!previous.reported){
      previous.reported=true;
      console.warn('OAuth callback repeated',{elapsed_ms:now-previous.at});
    }
    const existing=callbacks.get(key);
    if(existing)return (await existing).clone();
    if(callbacks.size>=128)return worker.fetch(request,env,context);
    const pending=Promise.resolve().then(()=>worker.fetch(request,env,context));
    callbacks.set(key,pending);
    try{return (await pending).clone();}
    finally{if(callbacks.get(key)===pending)callbacks.delete(key);}
  }
  return http.createServer(async (req,res) => {
    try {
      const chunks=[]; let size=0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBody) { res.writeHead(413); res.end(); return; }
        chunks.push(chunk);
      }
      const headers = new Headers();
      for (let i=0;i<req.rawHeaders.length;i+=2) {
        const name=req.rawHeaders[i].toLowerCase();
        if (!['host','x-real-ip','x-nexoraid-client-ip','cf-connecting-ip','connection','transfer-encoding'].includes(name))
          headers.append(name,req.rawHeaders[i+1]);
      }
      const ip = req.headers['x-real-ip'];
      if (typeof ip === 'string' && /^[0-9a-f:.]{2,64}$/i.test(ip)) headers.set('x-nexoraid-client-ip',ip);
      const url = new URL(req.url, env.PUBLIC_ORIGIN);
      if (url.origin !== env.PUBLIC_ORIGIN) {res.writeHead(400);res.end();return;}
      const method = req.method || 'GET';
      const request = new Request(url,{method,headers,...(!['GET','HEAD'].includes(method)&&size ? {body:Buffer.concat(chunks)} : {})});
      const pending=[];
      const response = await fetchWorker(request,{waitUntil(p){pending.push(Promise.resolve(p).catch(()=>{}));}});
      res.statusCode=response.status;
      for (const [name,value] of response.headers) if(name !== 'set-cookie') res.setHeader(name,value);
      const cookies=response.headers.getSetCookie();
      if(cookies.length) res.setHeader('set-cookie',cookies);
      res.end(method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
      await Promise.all(pending);
    } catch {
      if (!res.headersSent) res.writeHead(500,{'cache-control':'no-store'});
      res.end();
    }
  });
}

async function main() {
  const origin = new URL(process.env.PUBLIC_ORIGIN || '');
  if (origin.protocol !== 'https:' || origin.origin !== process.env.PUBLIC_ORIGIN)
    throw Error('PUBLIC_ORIGIN must be an HTTPS origin without a trailing slash');
  const filename = process.env.NEXORAID_DB_PATH;
  if (!filename || !(await stat(filename)).isFile()) throw Error('Existing database required');
  const assetDirectory=process.env.NEXORAID_ASSET_DIR || 'dist';
  const release=await readReleaseSha(assetDirectory);
  const env = {...process.env, RELEASE_SHA:release, NEXORAID_NODE_ORIGIN:origin.origin, DB:openSqliteBinding(filename),
    ASSETS:assetBinding(process.env.NEXORAID_ASSET_DIR || 'dist'),
    NEXORAID_CLIENT_IP_HEADER:'x-nexoraid-client-ip',
    ...(process.env.NEXORAID_MEMBERSHIP_SOCKET ? {DISCORD_MEMBERSHIP_BOT_TOKEN:'local-bridge',DISCORD_MEMBERSHIP_FETCH:membershipBridgeFetch(process.env.NEXORAID_MEMBERSHIP_SOCKET)} : {}),
    PUBLIC_RATE_LIMIT_REQUIRED:'true',PUBLIC_CATALOG_LIMIT:createLimiter(120),PUBLIC_OAUTH_LIMIT:createLimiter(20)};
  const worker = (await import('../worker.mjs')).default;
  const port = Number(process.env.PORT || 3100);
  if (!Number.isInteger(port) || port<1 || port>65535) throw Error('Invalid port');
  const server = makeServer(worker,env);
  server.listen(port,'127.0.0.1',()=>console.log('NEXORAID listening on loopback port '+port));
  const stop=()=>server.close(()=>{env.DB.close();process.exit(0);});
  process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  main().catch(()=>{console.error('NEXORAID startup failed; check configuration and database access');process.exitCode=1;});
