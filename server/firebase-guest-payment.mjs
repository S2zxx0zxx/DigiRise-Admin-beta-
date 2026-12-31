import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {atomic} from './atomic.mjs';
import {consumeGuestRate} from './guest-access.mjs';
export function guestPaymentProvider(){
 const app=serverApp(),db=getDatabase(app),ref=db.ref('v3Finance');
 return {verify:token=>getAuth(app).verifyIdToken(token,true),atomic:fn=>atomic(ref,fn),read:async()=>(await ref.get()).val(),
  rate:(bucket,now,cap)=>atomic(db.ref('v3GuestPaymentRate/'+bucket),current=>consumeGuestRate(current,now,cap))};
}
