// Additive, inert sandbox-only PayU protocol candidate. No networking or persistence.
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {FinanceError} from './finance.mjs';
export const PAYMENT_URL='https://test.payu.in/_payment';
export const VERIFY_URL='https://test.payu.in/merchant/postservice?form=2';
const fail=(code,status=400)=>{throw new FinanceError(status,code)};
const hash=fields=>createHash('sha512').update(fields.join('|'),'utf8').digest('hex');
const exact=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const text=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[|\u0000-\u001f\u007f\uFFFD]/u.test(v)&&v.trim()===v;
const txn=v=>typeof v==='string'&&/^drp_[a-f0-9]{20}$/.test(v);
export function newPayuTestTransactionId(){return 'drp_'+randomBytes(10).toString('hex')}
function config(c){
 if(c?.mode!=='test'||!text(c.key,128)||!text(c.salt,256)||c.salt.length<16)fail('PAYU_TEST_NOT_CONFIGURED',503);
 return c;
}
function decimal(p){
 if(!Number.isSafeInteger(p)||p<=0)fail('PAYU_AMOUNT_INVALID');
 return String(BigInt(p)/100n)+'.'+String(BigInt(p)%100n).padStart(2,'0');
}
function parseAmount(v){
 if(typeof v!=='string'||! /^(?:0|[1-9]\d{0,13})(?:\.\d{1,2})?$/.test(v))fail('PAYU_AMOUNT_INVALID');
 const [whole,fraction='']=v.split('.');
 const p=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
 if(p>BigInt(Number.MAX_SAFE_INTEGER))fail('PAYU_AMOUNT_INVALID');
 return Number(p);
}
function binding(q){
 if(!txn(q?.txnid)||q.currency!=='INR'||!text(q.productinfo,100)||!text(q.firstname,60)||!text(q.email,254)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q.email)||!/^\d{10}$/.test(q.phone||''))fail('PAYU_BINDING_INVALID');
 return {txnid:q.txnid,amount:decimal(q.amountPaise),productinfo:q.productinfo,firstname:q.firstname,email:q.email,phone:q.phone,udf1:'digirise-test',udf2:'',udf3:'',udf4:'',udf5:''};
}
function callbackURL(origin,approved,browserReturn=false){
 try{const u=new URL(origin);if(origin!==approved||u.protocol!=='https:'||u.origin!==origin||u.username||u.password||u.port||!/(?:^|[.-])(?:staging|sandbox|test)(?:[.-]|$)/.test(u.hostname)||u.hostname==='digiriseindia.tech'||u.hostname==='www.digiriseindia.tech'||!u.hostname.endsWith('.digiriseindia.tech'))fail('PAYU_CALLBACK_ORIGIN_INVALID');return origin+(browserReturn===true?'/api/payu-return':'/api/payu-callback')}catch{fail('PAYU_CALLBACK_ORIGIN_INVALID')}
}
export function buildPayuTestForm(c,q,isolatedOrigin,{browserReturn=false}={}){
 const {key,salt}=config(c),b=binding(q),callback=callbackURL(isolatedOrigin,c.approvedOrigin,browserReturn);
 const signature=hash([key,b.txnid,b.amount,b.productinfo,b.firstname,b.email,b.udf1,b.udf2,b.udf3,b.udf4,b.udf5,'','','','','',salt]);
 return {action:PAYMENT_URL,method:'POST',fields:{key,...b,surl:callback,furl:callback,hash:signature}};
}
function parseForm(raw){
 if(typeof raw!=='string'||Buffer.byteLength(raw)>16384||/%(?![a-f0-9]{2})/i.test(raw))fail('PAYU_CALLBACK_INVALID');
 const result=Object.create(null);
 for(const[k,v]of new URLSearchParams(raw)){if(!/^[a-zA-Z0-9_]{1,80}$/.test(k)||Object.hasOwn(result,k)||v.includes('\uFFFD')||/[\u0000-\u001f\u007f]/u.test(v))fail('PAYU_CALLBACK_INVALID');result[k]=v}
 return result;
}
// Authenticate the complete fixed synthetic envelope before any persisted state access.
export function validatePayuTestCallbackEnvelope(c,raw){
 const{key,salt}=config(c),f=parseForm(raw);
 if(!exact(f.key,key)||!txn(f.txnid)||!['success','failure','pending','userCancelled'].includes(f.status)||! /^[0-9a-f]{128}$/i.test(f.hash||''))fail('PAYU_CALLBACK_INVALID');
 if(f.splitInfo||f.additionalCharges||f.additional_charges)fail('PAYU_CALLBACK_UNSUPPORTED');
 const amountPaise=parseAmount(f.amount);if(amountPaise<=0)fail('PAYU_AMOUNT_INVALID');
 const b=binding({txnid:f.txnid,currency:'INR',amountPaise,productinfo:'DigiRise sandbox quote',firstname:'Sandbox',email:'sandbox@example.invalid',phone:'9999999999'});
 for(const k of ['txnid','productinfo','firstname','email','udf1','udf2','udf3','udf4','udf5'])if(f[k]!==b[k])fail('PAYU_CALLBACK_BINDING_MISMATCH');
 const signature=hash([salt,f.status,'','','','','',f.udf5,f.udf4,f.udf3,f.udf2,f.udf1,f.email,f.firstname,f.productinfo,f.amount,f.txnid,f.key]);
 if(!exact(signature,f.hash.toLowerCase()))fail('PAYU_CALLBACK_SIGNATURE_INVALID',401);
 return {txnid:f.txnid,amountPaise,status:'verification_required'};
}
export function validatePayuTestCallback(c,q,raw){
 const b=binding(q),envelope=validatePayuTestCallbackEnvelope(c,raw);
 if(envelope.txnid!==b.txnid||envelope.amountPaise!==q.amountPaise||b.productinfo!=='DigiRise sandbox quote'||b.firstname!=='Sandbox'||b.email!=='sandbox@example.invalid')fail('PAYU_CALLBACK_BINDING_MISMATCH');
 return {txnid:b.txnid,status:'verification_required'};
}
export function buildPayuTestVerifyRequest(c,q){
 const{key,salt}=config(c),{txnid}=binding(q),command='verify_payment';
 return {url:VERIFY_URL,method:'POST',redirect:'error',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({key,command,var1:txnid,hash:hash([key,command,txnid,salt])}).toString()};
}
export function verifiedPayuTestObservation(c,q,response){
 const{key}=config(c),b=binding(q),details=response?.transaction_details;
 if(response?.status!==1||!details||typeof details!=='object'||Array.isArray(details)||Object.keys(details).length!==1||!Object.hasOwn(details,b.txnid))fail('PAYU_CAPTURE_UNVERIFIED',409);
 const r=details[b.txnid];
 if(!r||r.txnid!==b.txnid||typeof r.mihpayid!=='string'||!/^\d{1,40}$/.test(r.mihpayid)||r.productinfo!==b.productinfo||r.firstname!==b.firstname||r.udf1!==b.udf1||(r.key!==undefined&&!exact(r.key,key))||(r.email!==undefined&&r.email!==b.email)||(r.currency!==undefined&&r.currency!=='INR')||parseAmount(r.amt)!==q.amountPaise||parseAmount(r.transaction_amount)!==q.amountPaise||(r.additional_charges!==undefined&&parseAmount(r.additional_charges)!==0)||(r.disc!==undefined&&parseAmount(r.disc)!==0)||['offerAvailed','offer_key','splitInfo'].some(k=>r[k]!==undefined&&r[k]!==null&&r[k]!=='')||['udf2','udf3','udf4','udf5'].some(k=>r[k]!==undefined&&r[k]!=='') )fail('PAYU_CAPTURE_UNVERIFIED',409);
 const net=r.net_amount_debit===undefined?null:parseAmount(typeof r.net_amount_debit==='number'?String(r.net_amount_debit):r.net_amount_debit);
 const base={provider:'payu_test',txnid:b.txnid,paymentId:r.mihpayid,currency:'INR',amountPaise:q.amountPaise};
 if(r.status==='success'&&r.unmappedstatus==='captured'){
  if(net!==null&&net!==q.amountPaise)fail('PAYU_CAPTURE_UNVERIFIED',409);
  return {...base,status:'captured'};
 }
 // Provider outcome is an observation only. Even failed or cancelled does not
 // prove irrevocable finality or absence of a temporary bank hold/reversal.
 const granular=typeof r.unmappedstatus==='string'?r.unmappedstatus.toLowerCase():'';
 const supported=(r.status==='failure'&&['failed','usercancelled','bounced','dropped'].includes(granular))||(r.status==='pending'&&['pending','in progress','inprogress'].includes(granular))||(r.status==='success'&&granular==='auth');
 if(!supported||(net!==null&&net!==0&&net!==q.amountPaise))fail('PAYU_CAPTURE_UNVERIFIED',409);
 return {...base,status:'noncapture_observed',providerStatus:r.status,providerUnmappedStatus:granular};
}
export function verifiedPayuTestCapture(c,q,response){
 const observed=verifiedPayuTestObservation(c,q,response);if(observed.status!=='captured')fail('PAYU_CAPTURE_UNVERIFIED',409);return observed;
}