import {checkoutHandler} from '../server/checkout-http.mjs';
import {createTestOrder,fetchTestOrder} from '../server/checkout-razorpay.mjs';
export default checkoutHandler({
 getProvider:async()=>{const {checkoutProvider}=await import('../server/firebase-checkout.mjs');return checkoutProvider()},
 createOrder:attempt=>createTestOrder({keyId:process.env.DR_RAZORPAY_KEY_ID,secret:process.env.DR_RAZORPAY_KEY_SECRET,attempt}),
 fetchOrder:orderId=>fetchTestOrder({keyId:process.env.DR_RAZORPAY_KEY_ID,secret:process.env.DR_RAZORPAY_KEY_SECRET,orderId})
});
