// Founder-only issuance; grant/session capability is bound to the exact
// synthetic sandbox context. No customer checkout, live route or provider calls.
import {createHmac,createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {FinanceError,principal} from './finance.mjs';
import {requireFounder} from './checkout-intent.mjs';
import {payuTestCheckoutCandidate,payuTestHandoffAdmission} from './payu-test-checkout.mjs';
const fail=(s,c)=>{throw new FinanceError(s,c)};
const COOKIE='__Host-digirise_payu_sandbox';
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const digest=t=>createHash('sha256').update(t).digest('hex');
function mac(c,kind,nonce){return createHmac('sha256',c.secret).update(JSON.stringify(['digirise-payu-sandbox-v1',kind,c.merchant,c.keyDigest,c.project,c.origin,nonce])).digest('base64url')}
function make(c,kind){const nonce=randomBytes(32).toString('base64url');return nonce+'.'+mac(c,kind,nonce)}
function tokenHash(c,kind,value){
 if(typeof value!=='string'||! /^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/.test(value))fail(401,'PAYU_HANDOFF_ACCESS_REQUIRED');
 const [nonce,signature]=value.split('.');
 if(!timingSafeEqual(Buffer.from(signature),Buffer.from(mac(c,kind,nonce))))fail(401,'PAYU_HANDOFF_ACCESS_REQUIRED');
 return digest(value);
}
function cookie(v,age){return COOKIE+'='+v+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+age}
function session(c,req){
 const raw=req.headers?.cookie;if(typeof raw!=='string'||raw.length>8192)fail(401,'PAYU_HANDOFF_ACCESS_REQUIRED');
 const items=raw.split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));
 if(items.length!==1)fail(401,'PAYU_HANDOFF_ACCESS_REQUIRED');
 return tokenHash(c,'session',items[0].slice(COOKIE.length+1));
}
async function input(req){
 const l=req.headers?.['content-length'];if(l!==undefined&&(!/^\d+$/.test(l)||Number(l)>2048))fail(413,'BODY_TOO_LARGE');
 let raw=req.body;
 if(raw===undefined){let n=0;const chunks=[];for await(const chunk of req){const b=Buffer.from(chunk);n+=b.length;if(n>2048)fail(413,'BODY_TOO_LARGE');chunks.push(b)}try{raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,n))}catch{fail(400,'INVALID_JSON')}}
 if(raw&&typeof raw==='object'&&!Array.isArray(raw)){try{raw=JSON.stringify(raw)}catch{fail(400,'INVALID_BODY')}}
 if(typeof raw!=='string'||Buffer.byteLength(raw)>2048)fail(400,'INVALID_BODY');
 try{return JSON.parse(raw)}catch{fail(400,'INVALID_JSON')}
}
export function payuTestHandoffHandler({env=process.env,getStore,now=Date.now,makeTxn,makeNonce}){
 let active=0;return async(req,res,workerEnv)=>{
  const runtime=workerEnv??env;
  for(const[k,v]of Object.entries({'Cache-Control':'private, no-store, max-age=0','Vary':'Cookie, Authorization','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; sandbox"}))res.setHeader(k,v);
  const reply=(s,v)=>res.status(s).json(v);let admitted=false;
  try{
   const c=payuTestHandoffAdmission(runtime);let u;try{u=new URL(c.origin)}catch{fail(503,'PAYU_HANDOFF_NOT_ENABLED')}
   if(u.protocol!=='https:'||u.origin!==c.origin||u.port||u.username||u.password||!/(?:^|[.-])(?:staging|test|sandbox)(?:[.-]|$)/.test(u.hostname)||!u.hostname.endsWith('.digiriseindia.tech')||u.hostname==='www.digiriseindia.tech')fail(503,'PAYU_HANDOFF_NOT_ENABLED');
   if(req.headers?.host?.toLowerCase()!==u.host.toLowerCase()||req.headers?.origin!==u.origin||Object.keys(req.query||{}).length||['cross-site','same-site'].includes(req.headers?.['sec-fetch-site']))fail(403,'ORIGIN_FORBIDDEN');
   if(req.method!=='POST'){res.setHeader('Allow','POST');fail(405,'METHOD_NOT_ALLOWED')}
   if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))fail(415,'JSON_REQUIRED');
   const b=await input(req);
   let grant,sessionHash,bearer,rawSession;
   if((exact(b,['action','quoteId','revision'])&&b.action==='issue')||(exact(b,['action','quoteId','revision','expectedGeneration'])&&['reissue','revoke'].includes(b.action))){
    bearer=req.headers?.authorization;if(typeof bearer!=='string'||bearer.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(bearer))fail(401,'AUTH_REQUIRED');
   }else if(exact(b,['action','token'])&&b.action==='exchange'){grant=tokenHash(c,'grant',b.token);rawSession=make(c,'session');sessionHash=tokenHash(c,'session',rawSession)}
   else if(exact(b,['action'])&&['status','prepare','logout'].includes(b.action))sessionHash=session(c,req);
   else fail(400,'PAYU_HANDOFF_INVALID_ACTION');
   // Bad signatures never initialize Firebase. Real ingress needs independent
   // edge rate limits and tenant proof prior to enabling this candidate.
   if(active>=8){res.setHeader('Retry-After','2');fail(429,'PAYU_BUSY')}active++;admitted=true;
   const store=await getStore(runtime),api=payuTestCheckoutCandidate({env:runtime,store,now,makeTxn,makeNonce});
   if(bearer){
    let verified;try{verified=await store.verify(bearer.slice(7))}catch{fail(401,'AUTH_REQUIRED')}
    const actor=principal(verified,c.founder,now());requireFounder(actor);
    const input={quoteId:b.quoteId,revision:b.revision,...(b.action!=='issue'?{expectedGeneration:b.expectedGeneration}:{})};
    if(b.action==='revoke')return reply(200,await api.revokeHandoff(actor,input));
    const raw=make(c,'grant'),hash=tokenHash(c,'grant',raw),v=b.action==='reissue'?await api.reissueHandoff(actor,input,hash):await api.issueHandoff(actor,input,hash);
    return reply(201,{...v,url:c.origin+'/payu-test-handoff.html#'+raw});
   }
   if(grant){const v=await api.exchangeHandoff(grant,sessionHash);res.setHeader('Set-Cookie',cookie(rawSession,v.expiresInSeconds));return reply(200,{status:v.status})}
   if(b.action==='status')return reply(200,await api.handoffStatus(sessionHash));
   if(b.action==='prepare')return reply(200,await api.prepareHandoff(sessionHash));
   const v=await api.logoutHandoff(sessionHash);res.setHeader('Set-Cookie',cookie('',0));return reply(200,v);
  }catch(e){return reply(e instanceof FinanceError?e.status:503,{error:e instanceof FinanceError?e.code:'PAYU_HANDOFF_UNAVAILABLE'})}finally{if(admitted)active--}
 };
}
