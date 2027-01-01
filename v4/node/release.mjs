import {readFile} from 'node:fs/promises';
import path from 'node:path';

export function releaseSha(value){
  return typeof value==='string'&&/^[a-f0-9]{40}$/.test(value)?value:null;
}

export async function readReleaseSha(assetDirectory){
  try{
    const manifest=JSON.parse(await readFile(path.join(assetDirectory,'nexoraid-release.json'),'utf8'));
    return releaseSha(manifest.sha);
  }catch{return null;}
}
