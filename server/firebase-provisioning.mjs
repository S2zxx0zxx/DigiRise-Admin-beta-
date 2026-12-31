import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {FinanceError} from './finance.mjs';
import {atomic} from './atomic.mjs';
import {provisionPartner,stageMember,finishApplication} from './provisioning.mjs';
export function provisioningProvider(){
 const app=serverApp(),auth=getAuth(app),db=getDatabase(app);
 const identity=db.ref('v3Identity'),finance=db.ref('v3Finance');

 const adapter={
  async application(uid){return (await identity.child('applications').child(uid).get()).val()},
  user:uid=>auth.getUser(uid),
  stage:(intent,active)=>atomic(finance,s=>stageMember(s,intent,active)),
  async assignPartnerClaim(uid){
   const user=await auth.getUser(uid);
   if(user.disabled||!user.emailVerified||(user.customClaims?.role&&user.customClaims.role!=='partner')||Object.keys(user.customClaims||{}).some(k=>k!=='role'))throw new FinanceError(409,'IDENTITY_NOT_ELIGIBLE');
   // Never overwrite unexpected claims or grant legacy partnerCode access.
   if(user.customClaims?.role!=='partner')await auth.setCustomUserClaims(uid,{role:'partner'});
  },
  finish:(intent,when)=>atomic(identity,s=>finishApplication(s,intent,when))
 };
 return {verify:token=>auth.verifyIdToken(token,true),provision:(actor,uid,founderUid)=>provisionPartner({actor,uid,founderUid,adapter})};
}
