// Official read-only order payment collection; used solely to prove a failed
// attempt is safely retryable. Bound response and never return raw provider data
// to the guest or store card/contact information.
import {FinanceError} from './finance.mjs';
export async function fetchTestAttempts({keyId,secret,orderId,fetcher=fetch}){
 if(!/^rzp_test_[A-Za-z0-9]+$/.test(keyId||'')||typeof secret!=='string'||secret.length<8||!/^order_[A-Za-z0-9]{1,128}$/.test(orderId||''))throw new FinanceError(503,'ORDER_PROVIDER_NOT_CONFIGURED');
 const r=await fetcher('https://api.razorpay.com/v1/orders/'+encodeURIComponent(orderId)+'/payments',{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),headers:{Authorization:'Basic '+Buffer.from(keyId+':'+secret).toString('base64')}});
 if(!r.ok||!r.body)throw new FinanceError(503,'ORDER_RECONCILIATION_REQUIRED');
 const reader=r.body.getReader(),chunks=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>65536)throw new FinanceError(503,'ORDER_RECONCILIATION_REQUIRED');chunks.push(Buffer.from(value))}}
 finally{await reader.cancel().catch(()=>{})}
 try{
  const data=JSON.parse(Buffer.concat(chunks,n).toString('utf8'));if(!Array.isArray(data.items)||data.items.length>30)throw new Error('bounds');
  return {entity:data.entity,count:data.count,items:data.items.map(p=>({id:p?.id,order_id:p?.order_id,amount:p?.amount,currency:p?.currency,status:p?.status,captured:p?.captured}))};
 }catch{throw new FinanceError(503,'ORDER_RECONCILIATION_REQUIRED')}
}
