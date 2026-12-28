import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,stat,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {importSnapshot} from './import-snapshot.mjs';

test('private import checks integrity and never overwrites an existing file',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'nexo-import-'));
  try {
    const input=path.join(dir,'dump.sql'),output=path.join(dir,'new.sqlite');
    await writeFile(input,'CREATE TABLE users(id);CREATE TABLE sessions(id);CREATE TABLE orders(id);');
    await importSnapshot(input,output);
    assert.equal((await stat(output)).mode & 0o777,0o600);
    const before=await readFile(output);
    await assert.rejects(importSnapshot(input,output));
    assert.deepEqual(await readFile(output),before);
    await writeFile(input,'CREATE TABLE broken(id);');
    const bad=path.join(dir,'bad.sqlite');
    await assert.rejects(importSnapshot(input,bad));
    await assert.rejects(stat(bad));
  } finally {await rm(dir,{recursive:true,force:true});}
});
