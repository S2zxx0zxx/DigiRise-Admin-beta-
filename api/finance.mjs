import {financeHandler} from '../server/finance-http.mjs';

// The adapter is loaded lazily so disabled preview deployments never initialize Firebase.
export default financeHandler({getProvider:async()=>{
  const {provider}=await import('../server/firebase-finance.mjs');
  return provider();
}});
