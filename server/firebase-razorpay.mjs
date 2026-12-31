import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {FinanceError} from './finance.mjs';
import {atomic} from './atomic.mjs';
import {reconcileProviderPayment} from './razorpay-evidence.mjs';
import {autoOnboardCapturedOrder} from './guest-access.mjs';
async function providerRecord(path,key,secret){
 const response=await fetch('https://api.razorpay.com/v1/'+path,{headers:{Authorization:'Basic '+Buffer.from(key+':'+secret).toString('base64')},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
 if(!response.ok||!response.body)throw new FinanceError(503,'PAYMENT_PROVIDER_UNAVAILABLE');
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536)throw new FinanceError(503,'PAYMENT_PROVIDER_RESPONSE_TOO_LARGE');chunks.push(Buffer.from(value))}}finally{await reader.cancel().catch(()=>{})}
 try{return JSON.parse(Buffer.concat(chunks,size).toString('utf8'))}catch{throw new FinanceError(503,'PAYMENT_PROVIDER_RESPONSE_INVALID')}
}
export function razorpayProvider(){
 const app=serverApp(),ref=getDatabase(app).ref('v3Finance');
 return{
  async reconcile(event){
   const key=process.env.DR_RAZORPAY_KEY_ID,secret=process.env.DR_RAZORPAY_KEY_SECRET;
   if(!/^rzp_test_[A-Za-z0-9]+$/.test(key||'')||!secret||!/^pay_[A-Za-z0-9]{1,128}$/.test(event.paymentId))throw new FinanceError(503,'WEBHOOK_NOT_CONFIGURED');
   if(event.kind==='refund'&&!/^rfnd_[A-Za-z0-9]{1,128}$/.test(event.refundId))throw new FinanceError(400,'REFUND_ID_INVALID');
   const path='payments/'+encodeURIComponent(event.paymentId);
   // Fetch the individual refund and payment using server credentials; the
   // signed webhook identifies events but never supplies the accepted amount.
   const refund=event.kind==='refund'?await providerRecord(path+'/refunds/'+encodeURIComponent(event.refundId),key,secret):undefined;
   const record=await providerRecord(path,key,secret);
   await atomic(ref,current=>reconcileProviderPayment(current,event,record,refund));
   // Payment truth commits first. A failure in the separate idempotent
   // onboarding transaction returns a retryable webhook error without rolling
   // back verified payment evidence. The same event can safely replay.
   if(event.kind==='capture'&&process.env.DR_OS_V3_GUEST_ENABLED==='1'&&process.env.DR_OS_V3_AUTO_ONBOARD_ENABLED==='1'){
    const observedAt=Date.now();
    await atomic(ref,current=>autoOnboardCapturedOrder(current,record.order_id,record.id,observedAt));
   }
  }
 };
}
