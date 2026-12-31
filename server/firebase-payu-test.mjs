import {cert,getApps,initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {createHash} from 'node:crypto';
import {atomic} from './atomic.mjs';
import {validatedPayuFirebaseConfig} from './payu-firebase-scope.mjs';
import {FinanceError} from './finance.mjs';
// Explicit Worker bindings or server environment, never auth/database emulators.
const NAME='digirise-payu-test-v1';
let configuredDigest;
const fail=()=>{throw new FinanceError(503,'PAYU_TEST_NOT_CONFIGURED')};
export function payuTestStore(env=process.env){
 const {projectId,databaseURL,raw,service}=validatedPayuFirebaseConfig(env);
 const digest=createHash('sha256').update(JSON.stringify([projectId,databaseURL,raw])).digest('hex');
 let app=getApps().find(a=>a.name===NAME);
 if(app&&configuredDigest!==digest)fail();
 if(!app){try{app=initializeApp({credential:cert(service),projectId,databaseURL},NAME);configuredDigest=digest}catch{fail()}}
 if(app.options.projectId!==projectId||app.options.databaseURL!==databaseURL)fail();
 const ref=getDatabase(app).ref('v3Finance');
 return {verify:token=>getAuth(app).verifyIdToken(token,true),read:async()=>(await ref.get()).val(),atomic:fn=>atomic(ref,fn)};
}
