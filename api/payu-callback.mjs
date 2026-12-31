import {payuTestHandler} from '../server/payu-test-http.mjs';
import {verifyPayuTestRequest} from '../server/payu-test-provider.mjs';
export default payuTestHandler({kind:'callback',getStore:async env=>{const {payuTestStore}=await import('../server/firebase-payu-test.mjs');return payuTestStore(env)},verifyProvider:verifyPayuTestRequest});
