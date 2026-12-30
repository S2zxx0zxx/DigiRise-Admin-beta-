// Server-only provider adapter. No service-account data reaches the browser.
import {cert,getApps,initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {FinanceError,executeFinance,viewFinance} from './finance.mjs';

const NAME='digirise-os-v3';
export function serverApp(){
  const existing=getApps().find(a=>a.name===NAME);
  if(existing)return existing;
  const projectId=process.env.DR_FIREBASE_PROJECT_ID;
  const databaseURL=process.env.DR_FIREBASE_DATABASE_URL;
  const service=JSON.parse(process.env.DR_FIREBASE_SERVICE_ACCOUNT_JSON||'null');
  if(!projectId||!databaseURL||!service||service.project_id!==projectId)throw new FinanceError(503,'FINANCE_NOT_CONFIGURED');
  const url=new URL(databaseURL);
  if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash||!/(\.firebaseio\.com|\.firebasedatabase\.app)$/.test(url.hostname))throw new FinanceError(503,'FINANCE_NOT_CONFIGURED');
  return initializeApp({credential:cert(service),projectId,databaseURL},NAME);
}
export function provider(){
  const firebase=serverApp();
  const ref=getDatabase(firebase).ref('v3Finance');
  return {
    verify:token=>getAuth(firebase).verifyIdToken(token,true),
    async read(actor,partnerId){
      // A single snapshot preserves membership + ledger consistency.
      return viewFinance((await ref.get()).val(),actor,partnerId);
    },
    async write(actor,command){
      // All credits, payout reservations and global evidence claims commit together.
      // RTDB may invoke this reducer repeatedly; no effects inside it.
      // Explicitly prime the local cache; an initial null is not an empty ledger.
      await ref.get();
      let rejected;
      const result=await ref.transaction(current=>{
        rejected=undefined;
        try{return executeFinance(current,actor,command)}
        catch(error){rejected=error;return undefined}
      },undefined,false);
      if(!result.committed)throw rejected||new FinanceError(409,'TRANSACTION_ABORTED');
      return viewFinance(result.snapshot.val(),actor,command.partnerId);
    }
  };
}
