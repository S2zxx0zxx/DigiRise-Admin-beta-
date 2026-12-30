import {test} from 'node:test';import assert from 'node:assert/strict';
import {isolatedStaging} from '../server/staging.mjs';
test('every candidate requires explicitly matching non-legacy Firebase staging project',()=>{
 assert.equal(isolatedStaging({}),false);
 assert.equal(isolatedStaging({DR_FIREBASE_PROJECT_ID:'a',DR_OS_V3_STAGING_PROJECT_ID:'b'}),false);
 assert.equal(isolatedStaging({DR_FIREBASE_PROJECT_ID:'digirise-partner-os',DR_OS_V3_STAGING_PROJECT_ID:'digirise-partner-os'}),false);
 assert.equal(isolatedStaging({DR_FIREBASE_PROJECT_ID:'isolated',DR_OS_V3_STAGING_PROJECT_ID:'isolated'}),true);
});
