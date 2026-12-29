import {DatabaseSync} from 'node:sqlite';
import {open,readFile,chmod,unlink,stat} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';

// Input must be a trusted, privately transferred SQL export. Never use a
// production database as the output. Existing files are never overwritten.
export async function importSnapshot(input,output) {
  if(!(await stat(input)).isFile())throw Error('Invalid input');
  const sql=await readFile(input,'utf8');
  const file=await open(output,'wx',0o600);
  await file.close();
  let db;
  try {
    db=new DatabaseSync(output);
    db.exec('PRAGMA foreign_keys=OFF');
    db.exec(sql);
    db.exec('PRAGMA foreign_keys=ON');
    const integrity=db.prepare('PRAGMA integrity_check').all();
    const foreign=db.prepare('PRAGMA foreign_key_check').all();
    if(integrity.length!==1 || integrity[0].integrity_check!=='ok' || foreign.length)
      throw Error('Integrity check failed');
    for(const table of ['users','sessions','orders'])
      if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
        throw Error('Required table missing');
    db.close();db=undefined;
    await chmod(output,0o600);
  } catch(error) {
    try{db?.close();}catch{}
    await unlink(output).catch(()=>{});
    throw error;
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  if(process.argv.length!==4){console.error('Usage: node import-snapshot.mjs export.sql new.sqlite');process.exitCode=1;}
  else importSnapshot(process.argv[2],process.argv[3])
    .then(()=>console.log('Snapshot imported; integrity checks passed.'))
    .catch(()=>{console.error('Import failed. Check the private snapshot and destination.');process.exitCode=1;});
}
