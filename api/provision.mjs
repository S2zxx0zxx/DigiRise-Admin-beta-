import {provisioningHandler} from '../server/provisioning-http.mjs';
export default provisioningHandler({getProvider:async()=>{const {provisioningProvider}=await import('../server/firebase-provisioning.mjs');return provisioningProvider()}});
