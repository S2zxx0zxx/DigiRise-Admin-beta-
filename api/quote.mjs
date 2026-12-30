import {quoteHandler} from '../server/quote-http.mjs';
export default quoteHandler({getProvider:async()=>{
 const {checkoutProvider}=await import('../server/firebase-checkout.mjs');return checkoutProvider();
}});
