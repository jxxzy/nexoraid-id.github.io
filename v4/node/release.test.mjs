import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {releaseSha,readReleaseSha} from './release.mjs';

test('release metadata rejects missing and malformed revisions',async t=>{
 const dir=await mkdtemp(path.join(tmpdir(),'nexo-release-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 assert.equal(await readReleaseSha(dir),null);
 assert.equal(releaseSha('main'),null);
 await writeFile(path.join(dir,'nexoraid-release.json'),JSON.stringify({sha:'a'.repeat(40)}));
 assert.equal(await readReleaseSha(dir),'a'.repeat(40));
 await writeFile(path.join(dir,'nexoraid-release.json'),'{invalid');
 assert.equal(await readReleaseSha(dir),null);
});
