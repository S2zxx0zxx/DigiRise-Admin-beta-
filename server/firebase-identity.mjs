import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {FinanceError} from './finance.mjs';
import {applicationQueue,applicationView,applyIdentity} from './identity.mjs';
export function identityProvider(){
 const app=serverApp(),ref=getDatabase(app).ref('v3Identity');
 return {
  verify:token=>getAuth(app).verifyIdToken(token,true),
  async status(actor){return applicationView((await ref.get()).val(),actor)},
  async queue(actor){return applicationQueue((await ref.get()).val(),actor)},
  async mutate(actor,input,when){
   await ref.get();let rejection;
   const result=await ref.transaction(current=>{
    rejection=undefined;
    try{return applyIdentity(current,actor,input,when)}catch(error){rejection=error;return undefined}
   },undefined,false);
   if(!result.committed)throw rejection||new FinanceError(409,'TRANSACTION_ABORTED');
   return input.type==='review'?applicationQueue(result.snapshot.val(),actor):applicationView(result.snapshot.val(),actor);
  }
 };
}
