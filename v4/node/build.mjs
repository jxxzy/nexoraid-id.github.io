import {spawnSync} from 'node:child_process';
import {copyFile,readdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';

const origin=new URL(process.env.PUBLIC_ORIGIN||'');
if(origin.protocol!=='https:' || origin.origin!==process.env.PUBLIC_ORIGIN ||
   !/^https:\/\/[a-z0-9.-]+$/i.test(origin.origin)) throw Error('Set an HTTPS PUBLIC_ORIGIN');
const result=spawnSync('npm',['run','build'],{stdio:'inherit',env:{...process.env,SITE_URL:origin.origin}});
if(result.status!==0)process.exit(result.status||1);
const portalFiles=['portal.html','portal.css','portal.mjs','portal-guest.mjs','portal-ui.mjs',
 'portal-core.mjs','portal-customer-sync.mjs','portal-history.mjs','portal-business.mjs',
 'portal-products.mjs','portal-owner.mjs','portal-catalog-images.mjs','portal-seller-review.mjs',
 'portal-seller-payout.mjs','portal-xlsx.mjs','portal-inventory.mjs','portal.webmanifest',
 'portal-sw.js','portal-offline.html'];
for(const name of portalFiles)await copyFile(path.join('v4',name),path.join('dist',name));
// The existing public build contains links to the previous API origin.
async function rewrite(dir) {
  for(const entry of await readdir(dir,{withFileTypes:true})){
    const file=path.join(dir,entry.name);
    if(entry.isDirectory())await rewrite(file);
    else if(entry.isFile() && /\.(html|js|mjs|css|webmanifest|json)$/.test(file)){
      const before=await readFile(file,'utf8');
      const after=before.replaceAll('https://nexoraid-v4.nexoraid.workers.dev',origin.origin);
      if(after!==before)await writeFile(file,after);
    }
  }
}
await rewrite('dist');
