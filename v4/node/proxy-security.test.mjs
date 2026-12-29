import test from 'node:test';
import assert from 'node:assert/strict';
import {makeServer} from './server.mjs';
import {reportFrontendError} from '../error-webhook.mjs';

test('Azure accepts only the reverse proxy client IP', async t => {
  const server=makeServer({async fetch(request) {
    return Response.json({
      client:request.headers.get('x-nexoraid-client-ip'),
      cloudflare:request.headers.get('cf-connecting-ip'),
      real:request.headers.get('x-real-ip')
    });
  }},{PUBLIC_ORIGIN:'https://nexoraid.example'});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/test',{
    headers:{'x-real-ip':'192.0.2.10','cf-connecting-ip':'192.0.2.99','x-nexoraid-client-ip':'192.0.2.99'}
  });
  assert.deepEqual(await response.json(),{client:'192.0.2.10',cloudflare:null,real:null});
});

test('frontend diagnostics rate limit uses the configured trusted IP header', async () => {
  const keys=[];
  const env={PUBLIC_ORIGIN:'https://nexoraid.example',NEXORAID_CLIENT_IP_HEADER:'x-nexoraid-client-ip',
    NEXORAID_WEB_ERROR_WEBHOOK_URL:'https://discord.com/api/webhooks/123/test',
    PUBLIC_CATALOG_LIMIT:{async limit({key}){keys.push(key);return {success:true};}}};
  for(const spoof of ['192.0.2.1','192.0.2.2']){
    const request=new Request(env.PUBLIC_ORIGIN+'/api/diagnostics/frontend-js',{method:'POST',
      headers:{origin:env.PUBLIC_ORIGIN,'sec-fetch-site':'same-origin',
        'x-nexoraid-client-ip':'192.0.2.10','cf-connecting-ip':spoof}});
    assert.equal((await reportFrontendError(request,env,{waitUntil(){}},async()=>true)).status,204);
  }
  assert.equal(keys.length,2);
  assert.equal(keys[0],keys[1]);
});
