import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {FinanceError} from './finance.mjs';
import {provisionPartner,stageMember,finishApplication} from './provisioning.mjs';
export function provisioningProvider(){
 const app=serverApp(),auth=getAuth(app),db=getDatabase(app);
 const identity=db.ref('v3Identity'),finance=db.ref('v3Finance');
 async function transact(ref,reducer){
  await ref.get();let rejection;
  const result=await ref.transaction(current=>{rejection=undefined;try{return reducer(current)}catch(e){rejection=e;return undefined}},undefined,false);
  if(!result.committed)throw rejection||new FinanceError(409,'TRANSACTION_ABORTED');
 }
 const adapter={
  async application(uid){return (await identity.child('applications').child(uid).get()).val()},
  user:uid=>auth.getUser(uid),
  stage:(intent,active)=>transact(finance,s=>stageMember(s,intent,active)),
  async assignPartnerClaim(uid){
   const user=await auth.getUser(uid);
   if(user.disabled||!user.emailVerified||(user.customClaims?.role&&user.customClaims.role!=='partner')||Object.keys(user.customClaims||{}).some(k=>k!=='role'))throw new FinanceError(409,'IDENTITY_NOT_ELIGIBLE');
   // Never overwrite unexpected claims or grant legacy partnerCode access.
   if(user.customClaims?.role!=='partner')await auth.setCustomUserClaims(uid,{role:'partner'});
  },
  finish:(intent,when)=>transact(identity,s=>finishApplication(s,intent,when))
 };
 return {verify:token=>auth.verifyIdToken(token,true),provision:(actor,uid,founderUid)=>provisionPartner({actor,uid,founderUid,adapter})};
}
