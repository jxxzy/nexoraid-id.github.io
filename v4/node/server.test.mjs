import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,symlink,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {assetBinding,createLimiter,makeServer} from './server.mjs';

test('assets reject symlinks outside the build and private file types',async()=>{
  const tmp=await mkdtemp(path.join(os.tmpdir(),'nexo-test-'));
  try {
    const {mkdir}=await import('node:fs/promises');
    await mkdir(path.join(tmp,'dist'));
    await writeFile(path.join(tmp,'dist','index.html'),'hello');
    await writeFile(path.join(tmp,'secret.txt'),'private');
    await symlink(path.join(tmp,'secret.txt'),path.join(tmp,'dist','leak.txt'));
    await writeFile(path.join(tmp,'dist','.env'),'private');
    const assets=assetBinding(path.join(tmp,'dist'));
    const get=p=>assets.fetch(new Request('https://example.test'+p));
    assert.equal(await (await get('/index.html')).text(),'hello');
    assert.equal((await get('/leak.txt')).status,404);
    assert.equal((await get('/.env')).status,404);
    assert.equal((await get('/%2e%2e%2fsecret.txt')).status,404);
  } finally {await rm(tmp,{recursive:true,force:true});}
});
test('limiter denies after limit and caps tracked keys',async()=>{
  const limiter=createLimiter(2,60000,1);
  assert.equal((await limiter.limit({key:'a'})).success,true);
  assert.equal((await limiter.limit({key:'a'})).success,true);
  assert.equal((await limiter.limit({key:'a'})).success,false);
  assert.equal((await limiter.limit({key:'b'})).success,false);
});
test('HTTP bridge replaces untrusted client IP and preserves cookies',async()=>{
  const worker={async fetch(r){const h=new Headers();h.append('set-cookie','a=1; HttpOnly');h.append('set-cookie','b=2; HttpOnly');return Response.json({url:r.url,ip:r.headers.get('x-nexoraid-client-ip')},{headers:h});}};
  const server=makeServer(worker,{PUBLIC_ORIGIN:'https://example.test'});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/test',{headers:{'x-real-ip':'192.0.2.1','x-nexoraid-client-ip':'1.2.3.4'}});
    assert.deepEqual(await r.json(),{url:'https://example.test/api/test',ip:'192.0.2.1'});
    assert.equal(r.headers.getSetCookie().length,2);
  } finally {await new Promise(resolve=>server.close(resolve));}
});
