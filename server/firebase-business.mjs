import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {atomic} from './atomic.mjs';
import {businessView,businessCommand} from './business.mjs';
export function businessProvider(){
 const app=serverApp(),ref=getDatabase(app).ref('v3Finance');
 return{
  verify:token=>getAuth(app).verifyIdToken(token,true),
  async read(actor,view,cursor){return businessView((await ref.get()).val(),actor,view,cursor)},
  async write(actor,command,when){await atomic(ref,current=>businessCommand(current,actor,command,when))}
 };
}
