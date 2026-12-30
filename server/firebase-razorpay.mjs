import {getDatabase} from 'firebase-admin/database';
import {serverApp} from './firebase-finance.mjs';
import {FinanceError} from './finance.mjs';
import {atomic} from './atomic.mjs';
import {reconcileProviderPayment} from './razorpay-evidence.mjs';
export function razorpayProvider(){
 const app=serverApp(),ref=getDatabase(app).ref('v3Finance');
 return{
  async reconcile(event){
   const key=process.env.DR_RAZORPAY_KEY_ID,secret=process.env.DR_RAZORPAY_KEY_SECRET;
   if(!/^rzp_test_[A-Za-z0-9]+$/.test(key||'')||!secret||!/^pay_[A-Za-z0-9]{1,128}$/.test(event.paymentId))throw new FinanceError(503,'WEBHOOK_NOT_CONFIGURED');
   const response=await fetch('https://api.razorpay.com/v1/payments/'+encodeURIComponent(event.paymentId),{headers:{Authorization:'Basic '+Buffer.from(key+':'+secret).toString('base64')},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
   if(!response.ok)throw new FinanceError(503,'PAYMENT_PROVIDER_UNAVAILABLE');
   const reader=response.body.getReader(),chunks=[];let size=0;
   try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536)throw new FinanceError(503,'PAYMENT_PROVIDER_RESPONSE_TOO_LARGE');chunks.push(Buffer.from(value))}}finally{await reader.cancel().catch(()=>{})}
   const record=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
   await atomic(ref,current=>reconcileProviderPayment(current,event,record));
  }
 };
}
