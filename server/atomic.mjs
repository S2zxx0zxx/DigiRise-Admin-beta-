import {FinanceError} from './finance.mjs';
// RTDB invokes transactions with the local cache, often null on a cold server.
// Never abort on stale local data: return it unchanged so the server compares
// hashes and invokes the reducer again with the authoritative value if different.
// A committed no-op after a rejected reducer is reported as an error, not success.
export async function atomic(ref,reducer){
 let rejected;
 const result=await ref.transaction(current=>{
  rejected=undefined;
  try{return reducer(current)}catch(error){rejected=error;return current}
 },undefined,false);
 if(!result.committed)throw rejected||new FinanceError(409,'TRANSACTION_ABORTED');
 if(rejected)throw rejected;
 return result.snapshot.val();
}
