import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {FinanceError} from './finance.mjs';
import {businessView,businessCommand} from './business.mjs';
export function businessProvider(){
 const app=serverApp(),ref=getDatabase(app).ref('v3Finance');
 return{
  verify:token=>getAuth(app).verifyIdToken(token,true),
  async read(actor,view,cursor){return businessView((await ref.get()).val(),actor,view,cursor)},
  async write(actor,command,when){await ref.get();let rejection;const result=await ref.transaction(current=>{rejection=undefined;try{return businessCommand(current,actor,command,when)}catch(e){rejection=e;return undefined}},undefined,false);if(!result.committed)throw rejection||new FinanceError(409,'TRANSACTION_ABORTED')}
 };
}
