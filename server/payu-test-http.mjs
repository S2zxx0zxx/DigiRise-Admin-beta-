import {FinanceError,principal} from './finance.mjs';
import {requireFounder} from './checkout-intent.mjs';
import {payuTestCheckoutCandidate,payuTestAdmission} from './payu-test-checkout.mjs';
const fail=(s,c)=>{throw new FinanceError(s,c)};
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
 const inFlight=new Set();let active=0;
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('X-Robots-Tag','noindex, nofollow');res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; sandbox");
  const reply=(s,v)=>res.status(s).json(v);let lock=null,admitted=false;
  try{
   const c=payuTestAdmission(env);
   let u;try{u=new URL(c.origin)}catch{fail(503,'PAYU_TEST_NOT_CONFIGURED')}
   if(u.protocol!=='https:'||u.origin!==c.origin||!/(?:^|[.-])(?:staging|test|sandbox)(?:[.-]|$)/.test(u.hostname)||!u.hostname.endsWith('.digiriseindia.tech')||u.hostname==='www.digiriseindia.tech')fail(503,'PAYU_TEST_NOT_CONFIGURED');
   if(req.headers?.host?.toLowerCase()!==u.host.toLowerCase()||Object.keys(req.query||{}).length)fail(403,'ORIGIN_FORBIDDEN');
   if(req.method!=='POST'){res.setHeader('Allow','POST');fail(405,'METHOD_NOT_ALLOWED')}
   if(active>=8){res.setHeader('Retry-After','2');fail(429,'PAYU_BUSY')}active++;admitted=true;
   const callback=kind==='callback';
   if(!callback&&kind!=='checkout')fail(503,'PAYU_TEST_NOT_CONFIGURED');
   if(!callback&&req.headers?.origin!==c.origin)fail(403,'ORIGIN_FORBIDDEN');
   if(!(callback?/^application\/x-www-form-urlencoded(?:\s*;|$)/i:/^application\/json(?:\s*;|$)/i).test(req.headers?.['content-type']||''))fail(415,'CONTENT_TYPE_REQUIRED');
   const raw=await rawBody(req,callback?16384:2048);
   let token,input,txn;
   if(callback){
    const f=new URLSearchParams(raw);txn=f.get('txnid');
    if(!/^drp_[a-f0-9]{20}$/.test(txn||'')||f.getAll('txnid').length!==1||f.getAll('hash').length!==1||! /^[a-f0-9]{128}$/i.test(f.get('hash')||''))fail(400,'PAYU_CALLBACK_INVALID');
    if(inFlight.has(txn)){res.setHeader('Retry-After','2');fail(429,'PAYU_BUSY')}lock=txn;inFlight.add(lock);
   }else{
    const h=req.headers?.authorization;if(typeof h!=='string'||h.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(h))fail(401,'AUTH_REQUIRED');token=h.slice(7);
    try{input=JSON.parse(raw)}catch{fail(400,'INVALID_JSON')}
   }
   const store=await getStore(),api=payuTestCheckoutCandidate({env,store,verifyProvider,now,makeTxn,makeNonce});
   if(callback)return reply(200,await api.reconcile(txn,raw));
   let verified;try{verified=await store.verify(token)}catch{fail(401,'AUTH_REQUIRED')}
   const actor=principal(verified,c.founder,now());requireFounder(actor);
   return reply(201,await api.begin(actor,input));
  }catch(e){return reply(e instanceof FinanceError?e.status:503,{error:e instanceof FinanceError?e.code:'PAYU_TEST_UNAVAILABLE'})}
  finally{if(lock)inFlight.delete(lock);if(admitted)active--}
 };
}
