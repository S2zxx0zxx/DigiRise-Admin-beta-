// Dependency-free fail-closed configuration validation; no SDK initialization.
import {isolatedDatabaseURL} from './staging.mjs';
import {FinanceError} from './finance.mjs';
const fail=()=>{throw new FinanceError(503,'PAYU_TEST_NOT_CONFIGURED')};
export function assertPayuFirebaseScope(env,processEnv=process.env){
 if(!isolatedDatabaseURL(env)||[env,processEnv].some(e=>e?.FIREBASE_AUTH_EMULATOR_HOST!==undefined||e?.FIREBASE_DATABASE_EMULATOR_HOST!==undefined))fail();
}
export function validatedPayuFirebaseConfig(env,processEnv=process.env){
 assertPayuFirebaseScope(env,processEnv);
 const projectId=env.DR_FIREBASE_PROJECT_ID,databaseURL=env.DR_FIREBASE_DATABASE_URL,raw=env.DR_FIREBASE_SERVICE_ACCOUNT_JSON;
 if(typeof raw!=='string'||raw.length>16384)fail();
 let service;try{service=JSON.parse(raw)}catch{fail()}
 if(!service||service.project_id!==projectId||service.type!=='service_account'||typeof service.client_email!=='string'||typeof service.private_key!=='string')fail();
 return {projectId,databaseURL,raw,service};
}
