import {payuTestHandoffHandler} from '../server/payu-test-handoff-http.mjs';
export default payuTestHandoffHandler({getStore:async env=>{const {payuTestStore}=await import('../server/firebase-payu-test.mjs');return payuTestStore(env)}});
