import {readFileSync,statSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {reconcile} from '../server/migration.mjs';
const [input,report,output]=process.argv.slice(2);
if(!input||!report||!output||new Set([input,report,output].map(x=>resolve(x))).size!==3){
 console.error('Usage: node scripts/migration-dry-run.mjs <private-input.json> <new-report.json> <new-disabled-candidate.json>');process.exit(2);
}
try{
 if(statSync(input).size>10_000_000)throw Error('Input exceeds bounded dry-run size');
 const result=reconcile(JSON.parse(readFileSync(input,'utf8')));
 const {state,...summary}=result;
 writeFileSync(report,JSON.stringify(summary,null,2)+'\n',{flag:'wx',mode:0o600});
 if(state)writeFileSync(output,JSON.stringify(state,null,2)+'\n',{flag:'wx',mode:0o600});
 console.log(result.readyForReview?'Dry-run candidate written disabled; independent review required.':'Reconciliation blocked; no candidate state written.');
 process.exitCode=result.readyForReview?0:1;
}catch{console.error('Dry-run failed. Check input, exclusive output paths, and permissions.');process.exitCode=2}
