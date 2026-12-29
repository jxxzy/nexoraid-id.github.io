import {stat} from 'node:fs/promises';
import {openSqliteBinding} from './sqlite-binding.mjs';
import worker from '../worker.mjs';

async function check() {
  const required=['PUBLIC_ORIGIN','NEXORAID_DB_PATH','DISCORD_CLIENT_ID','DISCORD_CLIENT_SECRET',
    'OWNER_DISCORD_ID','NEXORAID_BOT_API_KEY','NEXORAID_TICKET_MACHINE_KEY'];
  if(required.some(name=>!process.env[name])) throw Error('Required configuration missing');
  if(!process.env.DISCORD_MEMBERSHIP_BOT_TOKEN){
    if(!process.env.NEXORAID_MEMBERSHIP_SOCKET||!(await stat(process.env.NEXORAID_MEMBERSHIP_SOCKET)).isSocket()) throw Error('Required configuration missing');
  }
  const origin=new URL(process.env.PUBLIC_ORIGIN);
  if(origin.protocol!=='https:'||origin.origin!==process.env.PUBLIC_ORIGIN) throw Error('Invalid HTTPS origin');
  const actor=process.env.NEXORAID_BOT_API_KEY,machine=process.env.NEXORAID_TICKET_MACHINE_KEY;
  if(!/^[a-f0-9]{64}$/i.test(actor)||!/^[a-f0-9]{64}$/i.test(machine)||actor===machine)
    throw Error('Invalid or reused API credentials');
  if(!(await stat(process.env.NEXORAID_DB_PATH)).isFile()) throw Error('Database missing');
  const db=openSqliteBinding(process.env.NEXORAID_DB_PATH);
  try {
    const integrity=await db.prepare('PRAGMA quick_check').all();
    const foreign=await db.prepare('PRAGMA foreign_key_check').all();
    if(integrity.results.length!==1||integrity.results[0].quick_check!=='ok'||foreign.results.length)
      throw Error('Database integrity check failed');
    const response=await worker.fetch(new Request(origin.origin+'/api/health'),{
      ...process.env,NEXORAID_NODE_ORIGIN:origin.origin,DB:db
    });
    const health=await response.json();
    if(response.status!==200||health.database_ready!==true||health.login_configured!==true||health.schema!==37)
      throw Error('Application health or schema check failed');
  } finally {db.close();}
}
check().then(()=>console.log('NEXORAID preflight passed')).catch(error=>{
  console.error('NEXORAID preflight failed:',error instanceof Error&&/^(Required configuration missing|Invalid HTTPS origin|Invalid or reused API credentials|Database missing|Database integrity check failed|Application health or schema check failed)$/.test(error.message)?error.message:'configuration or database error');
  process.exitCode=1;
});
