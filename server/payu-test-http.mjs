import {FinanceError,principal} from './finance.mjs';
import {requireFounder} from './checkout-intent.mjs';
import {payuTestCheckoutCandidate,payuTestAdmission} from './payu-test-checkout.mjs';
import {validatePayuTestCallbackEnvelope} from './payu-test-core.mjs';
const fail=(s,c)=>{throw new FinanceError(s,c)};
// The browser return has no authenticated session requirement. Its POST must
// pass the same signature, binding and independent provider reconciliation.
// The response is fixed HTML, not a receipt or a claim inferred from redirect.
const BROWSER_RETURN=Buffer.from('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><title>PayU sandbox review</title><main><h1>Sandbox response received for review</h1><p>Return to the authorized Founder workspace to check the transaction review. This page does not confirm a real payment, invoice, settlement or credit. Do not retry a payment.</p></main></html>','utf8');
const callbackInFlight=new Set();
async function rawBody(req,cap){
 const length=req.headers?.['content-length'];
 if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>cap))fail(413,'BODY_TOO_LARGE');
 if(typeof req.body==='string'){if(Buffer.byteLength(req.body)>cap)fail(413,'BODY_TOO_LARGE');return req.body}
 if(req.body!==undefined)fail(400,'RAW_BODY_REQUIRED');
 const chunks=[];let n=0;
 for await(const chunk of req){const b=Buffer.from(chunk);n+=b.length;if(n>cap)fail(413,'BODY_TOO_LARGE');chunks.push(b)}
 try{return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,n))}catch{fail(400,'INVALID_BODY')}
}
export function payuTestHandler({kind,env=process.env,getStore,verifyProvider,now=Date.now,makeTxn,makeNonce}){
 let active=0;
 return async(req,res,workerEnv)=>{
  const runtimeEnv=workerEnv??env;
  res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('X-Robots-Tag','noindex, nofollow');res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; sandbox");
  const reply=(s,v)=>res.status(s).json(v);let lock=null,admitted=false;
  try{
   const c=payuTestAdmission(runtimeEnv);
   let u;try{u=new URL(c.origin)}catch{fail(503,'PAYU_TEST_NOT_CONFIGURED')}
   if(u.protocol!=='https:'||u.origin!==c.origin||!/(?:^|[.-])(?:staging|test|sandbox)(?:[.-]|$)/.test(u.hostname)||!u.hostname.endsWith('.digiriseindia.tech')||u.hostname==='www.digiriseindia.tech')fail(503,'PAYU_TEST_NOT_CONFIGURED');
   if(req.headers?.host?.toLowerCase()!==u.host.toLowerCase()||Object.keys(req.query||{}).length)fail(403,'ORIGIN_FORBIDDEN');
   if(req.method!=='POST'){res.setHeader('Allow','POST');fail(405,'METHOD_NOT_ALLOWED')}
   if(active>=8){res.setHeader('Retry-After','2');fail(429,'PAYU_BUSY')}active++;admitted=true;
   const browserReturn=kind==='return',callback=kind==='callback'||browserReturn;
   if(!callback&&kind!=='checkout')fail(503,'PAYU_TEST_NOT_CONFIGURED');
   if(!callback&&req.headers?.origin!==c.origin)fail(403,'ORIGIN_FORBIDDEN');
   if(!(callback?/^application\/x-www-form-urlencoded(?:\s*;|$)/i:/^application\/json(?:\s*;|$)/i).test(req.headers?.['content-type']||''))fail(415,'CONTENT_TYPE_REQUIRED');
   const raw=await rawBody(req,callback?16384:2048);
   let token,input,txn;
   if(callback){
    txn=validatePayuTestCallbackEnvelope(c.config,raw).txnid;
    lock=JSON.stringify([c.project,c.merchant,txn]);if(callbackInFlight.has(lock)){lock=null;res.setHeader('Retry-After','2');fail(429,'PAYU_BUSY')}callbackInFlight.add(lock);
   }else{
    const h=req.headers?.authorization;if(typeof h!=='string'||h.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(h))fail(401,'AUTH_REQUIRED');token=h.slice(7);
    try{input=JSON.parse(raw)}catch{fail(400,'INVALID_JSON')}
   }
   const store=await getStore(runtimeEnv),api=payuTestCheckoutCandidate({env:runtimeEnv,store,verifyProvider,now,makeTxn,makeNonce});
   if(callback){
    const result=await api.reconcile(txn,raw,{requireHandoff:browserReturn});
    if(!browserReturn)return reply(200,result);
    // A neutral 200 HTML page avoids cross-site Strict cookie assumptions and
    // does not leak transaction, amount, token, hash or provider data.
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.status(200).send(BROWSER_RETURN);
   }
   let verified;try{verified=await store.verify(token)}catch{fail(401,'AUTH_REQUIRED')}
   const actor=principal(verified,c.founder,now());requireFounder(actor);
   return reply(201,await api.begin(actor,input));
  }catch(e){return reply(e instanceof FinanceError?e.status:503,{error:e instanceof FinanceError?e.code:'PAYU_TEST_UNAVAILABLE'})}
  finally{if(lock)callbackInFlight.delete(lock);if(admitted)active--}
 };
}
