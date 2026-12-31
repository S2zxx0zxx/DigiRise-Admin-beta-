import {cert,getApps,initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {createHash} from 'node:crypto';
import {atomic} from './atomic.mjs';
import {isolatedDatabaseURL} from './staging.mjs';
import {FinanceError} from './finance.mjs';
// Explicit Worker bindings or server environment, never auth/database emulators.
const NAME='digirise-payu-test-v1';
let configuredDigest;
const fail=()=>{throw new FinanceError(503,'PAYU_TEST_NOT_CONFIGURED')};
export function assertPayuFirebaseScope(env,processEnv=process.env){
 if(!isolatedDatabaseURL(env)||[env,processEnv].some(e=>e?.FIREBASE_AUTH_EMULATOR_HOST!==undefined||e?.FIREBASE_DATABASE_EMULATOR_HOST!==undefined))fail();
}
export function payuTestStore(env=process.env){
 assertPayuFirebaseScope(env);
 const projectId=env.DR_FIREBASE_PROJECT_ID,databaseURL=env.DR_FIREBASE_DATABASE_URL,raw=env.DR_FIREBASE_SERVICE_ACCOUNT_JSON;
 if(typeof raw!=='string'||raw.length>16384)fail();
 let service;try{service=JSON.parse(raw)}catch{fail()}
 if(!service||service.project_id!==projectId||service.type!=='service_account'||typeof service.client_email!=='string'||typeof service.private_key!=='string')fail();
 const digest=createHash('sha256').update(JSON.stringify([projectId,databaseURL,raw])).digest('hex');
 let app=getApps().find(a=>a.name===NAME);
 if(app&&configuredDigest!==digest)fail();
 if(!app){try{app=initializeApp({credential:cert(service),projectId,databaseURL},NAME);configuredDigest=digest}catch{fail()}}
 if(app.options.projectId!==projectId||app.options.databaseURL!==databaseURL)fail();
 const ref=getDatabase(app).ref('v3Finance');
 return {verify:token=>getAuth(app).verifyIdToken(token,true),read:async()=>(await ref.get()).val(),atomic:fn=>atomic(ref,fn)};
}
