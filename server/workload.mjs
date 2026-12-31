// Bounded, isolate-local admission. No queued requests, stale data, or
// early release of an unsettled transaction. Not a distributed rate limit.
import {FinanceError} from './finance.mjs';
export function createWorkloadGate({reads=8,writes=3,perActorReads=2,perActorWrites=1}={}){
 const limits={read:[reads,perActorReads],write:[writes,perActorWrites]};
 for(const [global,actor] of Object.values(limits))if(!Number.isSafeInteger(global)||!Number.isSafeInteger(actor)||actor<1||global<actor||global>64)throw Error('INVALID_WORKLOAD_LIMIT');
 const counts={read:0,write:0},actors={read:new Map(),write:new Map()};
 return async function admit(kind,uid,operation){
  if(!Object.hasOwn(limits,kind)||typeof uid!=='string'||!uid||typeof operation!=='function')throw Error('INVALID_WORKLOAD_REQUEST');
  const [global,local]=limits[kind],map=actors[kind],n=map.get(uid)||0;
  if(counts[kind]>=global||n>=local)throw new FinanceError(429,'WORKSPACE_BUSY');
  counts[kind]++;map.set(uid,n+1);
  try{return await operation()}finally{
   counts[kind]--;const remaining=map.get(uid)-1;
   if(remaining===0)map.delete(uid);else map.set(uid,remaining);
  }
 };
}
