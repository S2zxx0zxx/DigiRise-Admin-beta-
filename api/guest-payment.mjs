import {guestPaymentHandler} from '../server/guest-payment-http.mjs';
import {fetchTestOrder} from '../server/checkout-razorpay.mjs';
import {fetchTestAttempts} from '../server/guest-payment-razorpay.mjs';
const credentials=()=>({keyId:process.env.DR_RAZORPAY_KEY_ID,secret:process.env.DR_RAZORPAY_KEY_SECRET});
export default guestPaymentHandler({
 getProvider:async()=>{const {guestPaymentProvider}=await import('../server/firebase-guest-payment.mjs');return guestPaymentProvider()},
 fetchOrder:orderId=>fetchTestOrder({...credentials(),orderId}),
 fetchAttempts:orderId=>fetchTestAttempts({...credentials(),orderId})
});
