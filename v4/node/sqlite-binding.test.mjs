import test from 'node:test';
import assert from 'node:assert/strict';
import {openSqliteBinding, positionalSql} from './sqlite-binding.mjs';
test('numbered, repeated and quoted SQL parameters', async () => {
  const db = openSqliteBinding(':memory:');
  try {
    const row = await db.prepare("SELECT ?2 AS b, ?1 AS a, ?2 AS again, '?' AS literal -- ?7\n").bind(1, 2).first();
    assert.deepEqual(row, {b:2,a:1,again:2,literal:'?'});
    assert.deepEqual(positionalSql("SELECT 'a''?1', ? /* ? */", [4]).args,[4]);
  } finally { db.close(); }
});
test('batch rolls back every statement on failure', async () => {
  const db = openSqliteBinding(':memory:');
  try {
    await db.prepare('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT UNIQUE)').run();
    await assert.rejects(db.batch([db.prepare('INSERT INTO t VALUES(?,?)').bind(1,'a'),db.prepare('INSERT INTO t VALUES(?,?)').bind(2,'a')]));
    assert.equal(await db.prepare('SELECT COUNT(*) n FROM t').first('n'),0);
    const results=await db.batch([db.prepare('INSERT INTO t VALUES(?,?)').bind(1,'a'),db.prepare('SELECT * FROM t')]);
    assert.equal(results[0].meta.changes,1);
    assert.deepEqual(results[1].results,[{id:1,name:'a'}]);
  } finally { db.close(); }
});
