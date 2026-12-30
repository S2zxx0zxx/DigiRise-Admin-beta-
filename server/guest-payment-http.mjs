import {FinanceError,principal} from './finance.mjs';
import {isolatedStaging} from './staging.mjs';
import {makeGuestToken,hashGuestToken} from './guest-access.mjs';
import {issuePaymentGrant,exchangePaymentGrant,revokePaymentGrant,logoutPayment,paymentView,reservePaymentLaunch,launchOrder,finishPaymentLaunch,paymentCheckoutOptions,recordPaymentHint,paymentSessionSeconds} from './guest-payment.mjs';
const fail=(s,c)=>{throw new FinanceError(s,c)};
const COOKIE='__Host-digirise_payment';
const maxBody=2048;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const cookie=(v,t)=>COOKIE+'='+v+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+t;
function sessionHash(req){
 const raw=req.headers?.cookie;
 if(typeof raw!=='string'||raw.length>8192)fail(401,'PAYMENT_ACCESS_REQUIRED');
 const items=raw.split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));
 if(items.length!==1)fail(401,'PAYMENT_ACCESS_REQUIRED');
 return hashGuestToken(items[0].slice(COOKIE.length+1));
}
function exactOrigin(raw){
 try{const u=new URL(raw);if(u.protocol!=='https:'||u.origin!==raw||u.username||u.password)fail(503,'GUEST_PAYMENT_NOT_ENABLED');return u}catch{fail(503,'GUEST_PAYMENT_NOT_ENABLED')}
}
function isolatedOrigins(env){
 const owner=exactOrigin(env.DR_OS_V3_GUEST_ORIGIN),payment=exactOrigin(env.DR_OS_V3_GUEST_PAYMENT_ORIGIN);
 // Never execute the payment SDK in the same hostname as an authenticated
 // Founder/Partner/customer-project workspace or reuse its host-only cookie.
 if(owner.hostname===payment.hostname)fail(503,'GUEST_PAYMENT_ORIGIN_NOT_ISOLATED');
 return {owner,payment};
}
function enforceHost(req,u){
 if(typeof req.headers?.host!=='string'||req.headers.host.toLowerCase()!==u.host.toLowerCase())fail(403,'ORIGIN_FORBIDDEN');
}
function enforcePost(req,u){
 enforceHost(req,u);if(req.headers?.origin!==u.origin||Object.keys(req.query||{}).length)fail(403,'ORIGIN_FORBIDDEN');
}
function readBody(req){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))fail(415,'JSON_REQUIRED');
 const n=Number(req.headers?.['content-length']||0);if(!Number.isSafeInteger(n)||n<0||n>maxBody)fail(413,'BODY_TOO_LARGE');
 try{const t=typeof req.body==='string'?req.body:JSON.stringify(req.body);if(!t||Buffer.byteLength(t)>maxBody)fail(413,'BODY_TOO_LARGE');return JSON.parse(t)}catch(e){if(e instanceof FinanceError)throw e;fail(400,'INVALID_JSON')}
}
export function guestPaymentHandler({env=process.env,getProvider,fetchOrder,fetchAttempts,now=Date.now,generate=makeGuestToken}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('Vary','Cookie, Authorization');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('X-Robots-Tag','noindex, nofollow');res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; sandbox");
  const reply=(s,d)=>res.status(s).json(d);
  try{
   if(env.DR_OS_V3_GUEST_PAYMENT_ENABLED!=='1'||env.DR_OS_V3_CHECKOUT_ENABLED!=='1'||env.DR_OS_V3_RAZORPAY_ENABLED!=='1'||!isolatedStaging(env)||!env.DR_FOUNDER_UID||!/^rzp_test_[A-Za-z0-9]+$/.test(env.DR_RAZORPAY_KEY_ID||'')||!env.DR_RAZORPAY_KEY_SECRET||!env.DR_RAZORPAY_WEBHOOK_SECRET)fail(503,'GUEST_PAYMENT_NOT_ENABLED');
   const {owner,payment}=isolatedOrigins(env);
   if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');fail(405,'METHOD_NOT_ALLOWED')}
   if(req.method==='GET'){
    enforceHost(req,payment);
    if(['cross-site','same-site'].includes(req.headers?.['sec-fetch-site'])||(req.headers?.origin&&req.headers.origin!==payment.origin))fail(403,'ORIGIN_FORBIDDEN');
    if(!exact(req.query||{},['action'])||req.query.action!=='status')fail(400,'INVALID_PAYMENT_ACTION');
    const hash=sessionHash(req),p=await getProvider();await p.rate('status',now(),180);
    return reply(200,paymentView(await p.read(),hash,now()));
   }
   const b=readBody(req);
   if(exact(b,['action','orderId'])&&['issue','revoke'].includes(b.action)){
    enforcePost(req,owner);const bearer=req.headers?.authorization;
    if(typeof bearer!=='string'||bearer.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(bearer))fail(401,'AUTH_REQUIRED');
    const p=await getProvider();await p.rate('founder',now(),60);
    let decoded;try{decoded=await p.verify(bearer.slice(7))}catch{fail(401,'AUTH_REQUIRED')}
    const actor=principal(decoded,env.DR_FOUNDER_UID,now());
    if(b.action==='revoke'){await p.atomic(s=>revokePaymentGrant(s,actor,b.orderId,now()));return reply(200,{status:'revoked'})}
    const raw=generate(),grant=hashGuestToken(raw),state=await p.atomic(s=>issuePaymentGrant(s,actor,b.orderId,grant,now()));
    return reply(201,{status:'link_created_test',url:payment.origin+'/guest-payment.html#'+raw,expiresInSeconds:Math.max(0,Math.floor((state.guestPayment.grants[grant].expiresAt-now())/1000))});
   }
   enforcePost(req,payment);
   if(exact(b,['action','token'])&&b.action==='exchange'){
    const grant=hashGuestToken(b.token),raw=generate(),hash=hashGuestToken(raw),p=await getProvider();
    await p.rate('exchange',now(),30);await p.atomic(s=>exchangePaymentGrant(s,grant,hash,now()));
    res.setHeader('Set-Cookie',cookie(raw,paymentSessionSeconds));return reply(200,{status:'authorized'});
   }
   if(exact(b,['action'])&&b.action==='logout'){
    let hash;try{hash=sessionHash(req)}catch{}if(hash){const p=await getProvider();await p.rate('logout',now(),90);await p.atomic(s=>logoutPayment(s,hash,now()))}
    res.setHeader('Set-Cookie',cookie('',0));return reply(200,{status:'signed_out'});
   }
   if(exact(b,['action'])&&b.action==='prepare'){
    const hash=sessionHash(req),launch=hashGuestToken(generate()),p=await getProvider();await p.rate('prepare',now(),24);
    const reserved=await p.atomic(s=>reservePaymentLaunch(s,hash,launch,now()));
    const {id}=launchOrder(reserved,hash,launch,now());
    const record=await fetchOrder(id);
    let attempts;
    if(record?.status==='attempted'&&record.amount_paid===0&&Number.isSafeInteger(record.attempts)&&record.attempts>0&&record.attempts<=30)attempts=await fetchAttempts(id);
    const state=await p.atomic(s=>finishPaymentLaunch(s,hash,launch,record,now(),attempts));
    return reply(200,paymentCheckoutOptions(state,hash,launch,env.DR_RAZORPAY_KEY_ID,now()));
   }
   if(exact(b,['action','orderId','paymentId','signature'])&&b.action==='callback'){
    const hash=sessionHash(req),p=await getProvider();await p.rate('callback',now(),48);
    const state=await p.atomic(s=>recordPaymentHint(s,hash,b,env.DR_RAZORPAY_KEY_SECRET,now()));
    // Response reflects the independently verified evidence if already present;
    // otherwise just a non-authoritative confirmation wait.
    return reply(200,paymentView(state,hash,now()));
   }
   fail(400,'INVALID_PAYMENT_ACTION');
  }catch(e){
   if(e instanceof FinanceError&&e.status===429)res.setHeader('Retry-After','60');
   return reply(e instanceof FinanceError?e.status:503,{error:e instanceof FinanceError?e.code:'GUEST_PAYMENT_UNAVAILABLE'});
  }
 };
}
