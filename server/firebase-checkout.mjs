import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {atomic} from './atomic.mjs';
export function checkoutProvider(){
 const app=serverApp(),ref=getDatabase(app).ref('v3Finance');
 return {verify:token=>getAuth(app).verifyIdToken(token,true),atomic:fn=>atomic(ref,fn),read:async()=>(await ref.get()).val()};
}
