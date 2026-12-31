import {randomBytes} from 'node:crypto';
import {FinanceError,principal} from './finance.mjs';
import {isolatedStaging} from './staging.mjs';
import {parseCheckoutRequest,requireFounder,reserveCheckout,checkoutAttempt,finishCheckout,holdCheckout,checkoutResult,recoverableCheckout} from './checkout-intent.mjs';
export function checkoutHandler({env=process.env,getProvider,createOrder,fetchOrder,now=Date.now,makeNonce=()=>randomBytes(32).toString('base64url')}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('Vary','Authorization');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');
  const reply=(status,data)=>res.status(status).json(data);
  try{
   if(env.DR_OS_V3_CHECKOUT_ENABLED!=='1'||!isolatedStaging(env)||!env.DR_FOUNDER_UID||!/^rzp_test_[A-Za-z0-9]+$/.test(env.DR_RAZORPAY_KEY_ID||'')||!env.DR_RAZORPAY_KEY_SECRET||!env.DR_RAZORPAY_WEBHOOK_SECRET)throw new FinanceError(503,'CHECKOUT_NOT_ENABLED');
   if(req.method!=='POST'){res.setHeader('Allow','POST');throw new FinanceError(405,'METHOD_NOT_ALLOWED')}
   const bearer=req.headers?.authorization;if(typeof bearer!=='string'||bearer.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(bearer))throw new FinanceError(401,'AUTH_REQUIRED');
   if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))throw new FinanceError(415,'JSON_REQUIRED');
   const length=Number(req.headers?.['content-length']||0);if(!Number.isSafeInteger(length)||length<0||length>2048)throw new FinanceError(413,'BODY_TOO_LARGE');
   let input;try{if(Buffer.byteLength(typeof req.body==='string'?req.body:JSON.stringify(req.body)||'')>2048)throw new FinanceError(413,'BODY_TOO_LARGE');input=parseCheckoutRequest(typeof req.body==='string'?JSON.parse(req.body):req.body)}catch(e){if(e instanceof FinanceError)throw e;throw new FinanceError(400,'INVALID_JSON')}
   const p=await getProvider();let token;try{token=await p.verify(bearer.slice(7))}catch{throw new FinanceError(401,'AUTH_REQUIRED')}
   const actor=principal(token,env.DR_FOUNDER_UID,now());requireFounder(actor);
   if(input.providerOrderId){
    const a=recoverableCheckout(await p.read(),actor,input,now());
    if(a.status==='created')return reply(200,{status:'order_created_test',orderId:a.orderId,amountPaise:a.quote.amountPaise,currency:a.quote.currency});
    // Owner provides only a candidate provider reference. Fetch actual provider
    // record and compare immutable receipt/amount/currency before mapping.
    const record=await fetchOrder(input.providerOrderId);
    if(record?.id!==input.providerOrderId)throw new FinanceError(409,'PROVIDER_ORDER_MISMATCH');
    const final=await p.atomic(s=>{
     const latest=recoverableCheckout(s,actor,input,now());
     return finishCheckout(s,input.quoteId,latest.nonce,record,now());
    });
    return reply(200,checkoutResult(final,input.quoteId,now()));
   }
   const nonce=makeNonce(),start=await p.atomic(s=>reserveCheckout(s,actor,input,nonce,now()));
   const a=checkoutAttempt(start,input.quoteId);
   if(a.nonce!==nonce)return reply(a.status==='created'?200:202,checkoutResult(start,input.quoteId,now()));
   try{
    const record=await createOrder(a);
    const final=await p.atomic(s=>finishCheckout(s,input.quoteId,nonce,record,now()));
    return reply(201,checkoutResult(final,input.quoteId,now()));
   }catch{
    // Never re-create an uncertain provider order. Persist review hold if DB
    // reachable; even if hold fails, reserved nonce prevents a retry POST.
    await p.atomic(s=>holdCheckout(s,input.quoteId,nonce,now())).catch(()=>{});
    return reply(202,{status:'reconciliation_required'});
   }
  }catch(error){return reply(error instanceof FinanceError?error.status:503,{error:error instanceof FinanceError?error.code:'CHECKOUT_UNAVAILABLE'})}
 };
}
