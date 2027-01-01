import {spawnSync} from 'node:child_process';
import {copyFile,readdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {releaseSha} from './release.mjs';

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


// Record the source revision only when supplied by the release process or
// established from a clean checkout. Unknown revisions remain null.
const git=(args)=>spawnSync('git',args,{encoding:'utf8'});
const explicit=process.env.NEXORAID_RELEASE_SHA;
if(explicit&&!releaseSha(explicit))throw Error('Invalid NEXORAID_RELEASE_SHA');
const head=git(['rev-parse','--verify','HEAD']);
const status=git(['status','--porcelain','--untracked-files=normal']);
const cleanHead=head.status===0&&status.status===0&&!status.stdout.trim()?releaseSha(head.stdout.trim()):null;
if(explicit&&cleanHead&&explicit!==cleanHead)throw Error('Release SHA does not match checkout');
await writeFile(path.join('dist','nexoraid-release.json'),JSON.stringify({sha:releaseSha(explicit)||cleanHead})+'\n');
