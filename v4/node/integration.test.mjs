import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import worker from '../worker.mjs';
import {openSqliteBinding} from './sqlite-binding.mjs';
import {sharedCartEnabled} from '../shared-cart-policy.mjs';
import {registryEnabled} from '../candidates/catalog-product-registry.mjs';

test('real V4 schema and worker operate on local SQLite',async()=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'nexo-v4-'));
  const file=path.join(dir,'test.sqlite');
  const sql=new DatabaseSync(file);
  let db;
  try {
    sql.exec('PRAGMA foreign_keys=ON');
    const migrations=new URL('../migrations/',import.meta.url);
    for(const name of readdirSync(migrations).filter(n=>n.endsWith('.sql')).sort())
      sql.exec(readFileSync(new URL(name,migrations),'utf8'));
    const owner='123456789012345678', token='a'.repeat(72);
    const hash=createHash('sha256').update(token).digest('hex');
    sql.prepare('INSERT INTO users(id,display_name,created_at) VALUES(?,?,?)').run(owner,'Test Owner',1);
    sql.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hash,owner,Math.floor(Date.now()/1000)+3600);
    sql.close();
    db=openSqliteBinding(file);
    const env={DB:db,PUBLIC_ORIGIN:'https://example.test',OWNER_DISCORD_ID:owner,
      NEXORAID_NODE_ORIGIN:'https://example.test',SHARED_CART_ENABLED:'true',
      DISCORD_CLIENT_ID:'test',DISCORD_CLIENT_SECRET:'test',OWNER_CATALOG_RELEASE_ENABLED:'true'};
    assert.equal(sharedCartEnabled(env),true);
    assert.equal(registryEnabled(env),true);
    assert.equal(registryEnabled({...env,PUBLIC_ORIGIN:'https://other.test'}),false);
    const call=(p,headers={})=>worker.fetch(new Request('https://example.test'+p,{headers}),env);
    const health=await call('/api/health');
    assert.equal(health.status,200);
    assert.equal((await health.json()).schema,37);
    assert.equal((await call('/api/me')).status,401);
    const me=await call('/api/me',{cookie:'nexo_session='+token});
    assert.equal(me.status,200);
    assert.equal((await me.json()).user.role,'owner');
    assert.equal((await call('/api/catalog')).status,200);
  } finally {
    try {sql.close();} catch {}
    if(db)db.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
