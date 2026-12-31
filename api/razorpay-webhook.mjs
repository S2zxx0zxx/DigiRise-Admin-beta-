import {razorpayHandler} from '../server/razorpay-http.mjs';
export default razorpayHandler({getProvider:async()=>{const {razorpayProvider}=await import('../server/firebase-razorpay.mjs');return razorpayProvider()}});
