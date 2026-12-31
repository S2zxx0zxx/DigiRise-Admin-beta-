import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {atomic} from './atomic.mjs';
import {projectAcceptedLead} from './intake-projection.mjs';
export function intakeProjectionProvider(){
 const ref=getDatabase(serverApp()).ref('v3Finance');
 return {async project(projection,now){await atomic(ref,current=>projectAcceptedLead(current,projection,now))}};
}
