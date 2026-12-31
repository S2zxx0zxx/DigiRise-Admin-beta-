import {identityHandler} from '../server/identity-http.mjs';
export default identityHandler({getProvider:async()=>{
 const {identityProvider}=await import('../server/firebase-identity.mjs');
 return identityProvider();
}});
