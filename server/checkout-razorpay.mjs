// Razorpay Orders API: test mode only, one POST per reserved intent.
// https://razorpay.com/docs/api/orders/create/
// No card, OTP, customer PII, automatic retry, redirect or money movement.
import {FinanceError} from './finance.mjs';
export async function createTestOrder({keyId,secret,attempt,fetcher=fetch}){
 if(!/^rzp_test_[A-Za-z0-9]+$/.test(keyId||'')||typeof secret!=='string'||secret.length<8||attempt?.status!=='creating'||!/^dr_[a-f0-9]{32}$/.test(attempt.receipt)||attempt.quote.currency!=='INR'||!Number.isSafeInteger(attempt.quote.amountPaise)||attempt.quote.amountPaise<=0)throw new FinanceError(503,'ORDER_PROVIDER_NOT_CONFIGURED');
 const response=await fetcher('https://api.razorpay.com/v1/orders',{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),
  headers:{Authorization:'Basic '+Buffer.from(keyId+':'+secret).toString('base64'),'Content-Type':'application/json'},
  body:JSON.stringify({amount:attempt.quote.amountPaise,currency:'INR',receipt:attempt.receipt,partial_payment:false})});
 return boundedOrder(response);
}
export async function fetchTestOrder({keyId,secret,orderId,fetcher=fetch}){
 if(!/^rzp_test_[A-Za-z0-9]+$/.test(keyId||'')||typeof secret!=='string'||secret.length<8||typeof orderId!=='string'||!/^order_[A-Za-z0-9]{1,128}$/.test(orderId))throw new FinanceError(503,'ORDER_PROVIDER_NOT_CONFIGURED');
 return boundedOrder(await fetcher('https://api.razorpay.com/v1/orders/'+encodeURIComponent(orderId),{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),headers:{Authorization:'Basic '+Buffer.from(keyId+':'+secret).toString('base64')}}));
}
async function boundedOrder(response){
 if(!response.ok||!response.body)throw new FinanceError(503,'ORDER_RECONCILIATION_REQUIRED');
 let size=0;const reader=response.body.getReader(),chunks=[];
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>65536)throw new FinanceError(503,'ORDER_RECONCILIATION_REQUIRED');chunks.push(Buffer.from(value))}}
 finally{await reader.cancel().catch(()=>{})}
 try{return JSON.parse(Buffer.concat(chunks,size).toString('utf8'))}catch{throw new FinanceError(503,'ORDER_RECONCILIATION_REQUIRED')}
}
