// Offline-only: inventory or produce a disabled review candidate. Never import into Firebase.
import {readFileSync,statSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {migrationInventory,reviewedMigration} from '../server/migration-review.mjs';
const [mode,...args]=process.argv.slice(2);
const read=p=>{if(statSync(p).size>10_000_000)throw Error('size');return JSON.parse(readFileSync(p,'utf8'))};
const write=(p,x)=>writeFileSync(p,JSON.stringify(x,null,2)+'\n',{flag:'wx',mode:0o600});
try{
 if(!['inventory','review'].includes(mode)||args.length!==(mode==='inventory'?2:4)||new Set(args.map(x=>resolve(x))).size!==args.length)throw Error('arguments');
 if(mode==='inventory'){write(args[1],migrationInventory(read(args[0])));console.log('Private collection inventory written; independent review required.')}
 else{
  const result=reviewedMigration(read(args[0]),read(args[1]));const {state,...summary}=result;write(args[2],summary);
  if(state)write(args[3],state);
  console.log(state?'Disabled candidate written; no import or activation.':'Review or reconciliation blocked; no candidate written.');process.exitCode=state?0:1;
 }
}catch{console.error('Offline migration review failed. Check private input, review and exclusive output paths.');process.exitCode=2}
