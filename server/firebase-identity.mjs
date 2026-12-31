import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {atomic} from './atomic.mjs';
import {applicationQueue,applicationView,applyIdentity} from './identity.mjs';
export function identityProvider(){
 const app=serverApp(),ref=getDatabase(app).ref('v3Identity');
 return {
  verify:token=>getAuth(app).verifyIdToken(token,true),
  revokeSelfSessions:uid=>getAuth(app).revokeRefreshTokens(uid),
  async status(actor){return applicationView((await ref.get()).val(),actor)},
  async queue(actor){return applicationQueue((await ref.get()).val(),actor)},
  async mutate(actor,input,when){
   const state=await atomic(ref,current=>applyIdentity(current,actor,input,when));
   return input.type==='review'?applicationQueue(state,actor):applicationView(state,actor);
  }
 };
}
