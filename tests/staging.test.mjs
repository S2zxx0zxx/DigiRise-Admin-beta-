import {test} from 'node:test';import assert from 'node:assert/strict';
import {isolatedStaging,isolatedDatabaseURL} from '../server/staging.mjs';
test('every candidate requires explicitly matching non-legacy Firebase staging project',()=>{
 assert.equal(isolatedStaging({}),false);
 assert.equal(isolatedStaging({DR_FIREBASE_PROJECT_ID:'a',DR_OS_V3_STAGING_PROJECT_ID:'b'}),false);
 assert.equal(isolatedStaging({DR_FIREBASE_PROJECT_ID:'digirise-partner-os',DR_OS_V3_STAGING_PROJECT_ID:'digirise-partner-os'}),false);
 assert.equal(isolatedStaging({DR_FIREBASE_PROJECT_ID:'isolated',DR_OS_V3_STAGING_PROJECT_ID:'isolated'}),true);
});

test('SDK namespace must match the isolated project and never target legacy production',()=>{
 const env={DR_FIREBASE_PROJECT_ID:'demo-digirise-os',DR_OS_V3_STAGING_PROJECT_ID:'demo-digirise-os'};
 const check=url=>isolatedDatabaseURL({...env,DR_FIREBASE_DATABASE_URL:url});
 for(const url of ['https://demo-digirise-os.firebaseio.com','https://demo-digirise-os-default-rtdb.firebaseio.com/','https://demo-digirise-os-default-rtdb.asia-southeast1.firebasedatabase.app/'])assert.equal(check(url),true,url);
 for(const url of [undefined,'https://digirise-partner-os-default-rtdb.firebaseio.com/','https://another-project-default-rtdb.firebaseio.com/','https://demo-digirise-os-default-rtdb.firebaseio.com.evil.invalid/','https://demo-digirise-os-default-rtdb.firebaseio.com:8443/','https://user@demo-digirise-os-default-rtdb.firebaseio.com/','https://demo-digirise-os-default-rtdb.firebaseio.com/?ns=digirise-partner-os','https://demo-digirise-os-default-rtdb.firebaseio.com/#x','https://demo-digirise-os-default-rtdb.firebaseio.com/v3Finance','http://demo-digirise-os.firebaseio.com/','not a URL'])assert.equal(check(url),false,String(url));
 assert.equal(isolatedDatabaseURL({DR_FIREBASE_PROJECT_ID:'digirise-partner-os',DR_OS_V3_STAGING_PROJECT_ID:'digirise-partner-os',DR_FIREBASE_DATABASE_URL:'https://digirise-partner-os-default-rtdb.firebaseio.com/'}),false);
});
