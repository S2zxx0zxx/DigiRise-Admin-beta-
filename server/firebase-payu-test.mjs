import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {atomic} from './atomic.mjs';
import {isolatedDatabaseURL} from './staging.mjs';
import {FinanceError} from './finance.mjs';
// Reuse existing root transaction only after exact project/database check,
// including the cached SDK app. No alternative project or emulator fallback.
export function payuTestStore(env=process.env){
 if(env!==process.env||!isolatedDatabaseURL(env))throw new FinanceError(503,'PAYU_TEST_NOT_CONFIGURED');
 const app=serverApp();
 if(app.options.projectId!==env.DR_FIREBASE_PROJECT_ID||app.options.databaseURL!==env.DR_FIREBASE_DATABASE_URL)throw new FinanceError(503,'PAYU_TEST_NOT_CONFIGURED');
 const ref=getDatabase(app).ref('v3Finance');
 return {verify:token=>getAuth(app).verifyIdToken(token,true),read:async()=>(await ref.get()).val(),atomic:fn=>atomic(ref,fn)};
}
