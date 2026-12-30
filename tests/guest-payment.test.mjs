import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {reserveCheckout,checkoutAttempt,finishCheckout} from '../server/checkout-intent.mjs';
import {reconcileProviderPayment} from '../server/razorpay-evidence.mjs';
import {hashGuestToken} from '../server/guest-access.mjs';
import {issuePaymentGrant,exchangePaymentGrant,revokePaymentGrant,logoutPayment,paymentView,reservePaymentLaunch,launchOrder,finishPaymentLaunch,paymentCheckoutOptions,recordPaymentHint} from '../server/guest-payment.mjs';
import {guestPaymentHandler} from '../server/guest-payment-http.mjs';
import {fetchTestAttempts} from '../server/guest-payment-razorpay.mjs';
const now=Date.now(),founder={role:'founder',uid:'F1',recent:true},raw=n=>Buffer.alloc(32,n).toString('base64url'),hash=n=>hashGuestToken(raw(n));
const secret='fixture_checkout_signing_only',keyId='rzp_test_fixture';
const env={DR_OS_V3_GUEST_PAYMENT_ENABLED:'1',DR_OS_V3_CHECKOUT_ENABLED:'1',DR_OS_V3_RAZORPAY_ENABLED:'1',DR_FIREBASE_PROJECT_ID:'demo-pay-fixture',DR_OS_V3_STAGING_PROJECT_ID:'demo-pay-fixture',DR_FOUNDER_UID:'F1',DR_OS_V3_GUEST_ORIGIN:'https://portal.example.test',DR_OS_V3_GUEST_PAYMENT_ORIGIN:'https://payment.example.test',DR_RAZORPAY_KEY_ID:keyId,DR_RAZORPAY_KEY_SECRET:secret,DR_RAZORPAY_WEBHOOK_SECRET:'fixture_webhook_secret_only'};
const ownerToken={uid:'F1',role:'founder',email_verified:true,auth_time:now/1000,firebase:{sign_in_provider:'password',sign_in_second_factor:'totp'}};
function fixture(){
 let s={schemaVersion:1,enabled:true,migrationAccepted:true,business:{enabled:true},checkoutEnabled:true,guestPayment:{enabled:true},checkoutQuotes:{}};
 for(let n=1;n<=2;n++){
  const id='Q'+n;
  s.checkoutQuotes[id]={id,revision:1,status:'approved',customerId:'C'+n,leadReference:'lead_'+n,catalogVersion:'catalog',contractVersion:'contract',termsVersion:'terms',scopeVersion:'scope',attribution:'none',commissionBps:0,commissionRefundPolicy:'manual_review_v1',approvedBy:'F1',approvedAt:now-1000,expiresAt:now+3600000,currency:'INR',amountPaise:n*10000,milestones:[{id:'scope',label:'Scope'}]};
  s=reserveCheckout(s,founder,{quoteId:id,revision:1},'nonce'+n,now);
  const a=checkoutAttempt(s,id);
  s=finishCheckout(s,id,'nonce'+n,{id:'order_TEST'+n,entity:'order',status:'created',currency:'INR',amount:n*10000,amount_paid:0,amount_due:n*10000,receipt:a.receipt},now+1);
 }return s;
}
const record=(s,id='order_TEST1',extra={})=>({id,entity:'order',status:'created',currency:'INR',amount:s.checkoutOrders[id].amountPaise,amount_paid:0,amount_due:s.checkoutOrders[id].amountPaise,receipt:s.checkoutOrders[id].receipt,attempts:0,...extra});
function access(s=fixture(),n=1){s=issuePaymentGrant(s,founder,'order_TEST'+n,hash(n),now+2);return exchangePaymentGrant(s,hash(n),hash(n+10),now+3)}
const err=(f,c)=>assert.throws(f,e=>e.code===c);
function callback(id='order_TEST1',payment='pay_TEST1'){return {orderId:id,paymentId:payment,signature:createHmac('sha256',secret).update(id+'|'+payment).digest('hex')}}
function capture(s,n=1){
 return reconcileProviderPayment(s,{kind:'capture',paymentId:'pay_TEST'+n},{id:'pay_TEST'+n,order_id:'order_TEST'+n,currency:'INR',amount:n*10000,amount_refunded:0,status:'captured',captured:true});
}
test('one-time scoped payment grants and separate hash-only sessions; reissue and revoke invalidate access',()=>{
 let s=fixture();
 err(()=>issuePaymentGrant(s,{role:'partner',uid:'P1',recent:true},'order_TEST1',hash(1),now),'ROLE_FORBIDDEN');
 err(()=>issuePaymentGrant(s,{...founder,recent:false},'order_TEST1',hash(1),now),'RECENT_AUTH_REQUIRED');
 s=access(s,1);s=access(s,2);
 assert.equal(paymentView(s,hash(11),now+4).orderReference,'order_TEST1');
 assert.equal(paymentView(s,hash(12),now+4).amountPaise,20000);
 err(()=>exchangePaymentGrant(s,hash(1),hash(77),now+4),'PAYMENT_ACCESS_REQUIRED');
 assert.ok(!JSON.stringify(s).includes(raw(1))&&!JSON.stringify(s).includes(raw(11)));
 s=issuePaymentGrant(s,founder,'order_TEST1',hash(3),now+5);
 err(()=>paymentView(s,hash(11),now+6),'PAYMENT_ACCESS_REQUIRED');assert.equal(paymentView(s,hash(12),now+6).orderReference,'order_TEST2');
 s=exchangePaymentGrant(s,hash(3),hash(13),now+6);
 s=revokePaymentGrant(s,founder,'order_TEST1',now+7);
 err(()=>paymentView(s,hash(13),now+8),'PAYMENT_ACCESS_REQUIRED');
 s=logoutPayment(s,hash(12),now+8);err(()=>paymentView(s,hash(12),now+9),'PAYMENT_ACCESS_REQUIRED');
});
test('expired grant/session, quote changed/expired and corrupted mapping never authorize payment',()=>{
 let s=issuePaymentGrant(fixture(),founder,'order_TEST1',hash(1),now);
 err(()=>exchangePaymentGrant(s,hash(1),hash(11),now+900001),'PAYMENT_ACCESS_REQUIRED');
 s=access();err(()=>paymentView(s,hash(11),now+30*60000+4),'PAYMENT_ACCESS_REQUIRED');
 const q=structuredClone(s);q.checkoutQuotes.Q1.amountPaise=1;assert.equal(paymentView(q,hash(11),now+5).status,'quote_review_required');
 const corrupt=structuredClone(s);corrupt.checkoutOrders.order_TEST1.amountPaise=1;err(()=>paymentView(corrupt,hash(11),now+5),'PAYMENT_ACCESS_REQUIRED');
});
test('prepare locks one launch and options only for exact provider order, immutable amount and test key',()=>{
 let s=access();s=reservePaymentLaunch(s,hash(11),hash(55),now+4);
 err(()=>reservePaymentLaunch(s,hash(11),hash(56),now+4),'CHECKOUT_IN_PROGRESS');
 assert.equal(launchOrder(s,hash(11),hash(55),now+5).id,'order_TEST1');
 err(()=>finishPaymentLaunch(s,hash(11),hash(55),record(s,'order_TEST2'),now+5),'PROVIDER_ORDER_MISMATCH');
 err(()=>finishPaymentLaunch(s,hash(11),hash(55),record(s,'order_TEST1',{amount:1}),now+5),'PROVIDER_ORDER_MISMATCH');
 err(()=>finishPaymentLaunch(s,hash(11),hash(55),record(s,'order_TEST1',{partial_payment:true}),now+5),'PROVIDER_ORDER_MISMATCH');
 s=finishPaymentLaunch(s,hash(11),hash(55),record(s),now+5);
 const v=paymentCheckoutOptions(s,hash(11),hash(55),keyId,now+5);
 assert.deepEqual(v,{testMode:true,status:'checkout_prepared',orderReference:'order_TEST1',amountPaise:10000,currency:'INR',keyId,timeoutSeconds:180});
 err(()=>paymentCheckoutOptions(s,hash(11),hash(55),'rzp_live_fake',now+5),'GUEST_PAYMENT_NOT_ENABLED');
 assert.equal(s.paymentEvidence,undefined);assert.equal(s.ledgers,undefined);
});
test('failed order attempts require complete independent failed-only collection; partial/captured/uncertain hold',()=>{
 const attempted=record(fixture(),'order_TEST1',{status:'attempted',attempts:1});
 const failed={entity:'collection',count:1,items:[{id:'pay_FAIL',order_id:'order_TEST1',amount:10000,currency:'INR',status:'failed',captured:false}]};
 const run=(r,attempts)=>{let s=reservePaymentLaunch(access(),hash(11),hash(55),now+4);s=finishPaymentLaunch(s,hash(11),hash(55),r,now+5,attempts);return paymentCheckoutOptions(s,hash(11),hash(55),keyId,now+5).status};
 assert.equal(run(attempted,failed),'checkout_prepared');
 assert.equal(run(attempted,undefined),'awaiting_confirmation');
 assert.equal(run(attempted,{...failed,count:2}),'awaiting_confirmation');
 assert.equal(run(attempted,{...failed,items:[{...failed.items[0],status:'authorized'}]}),'awaiting_confirmation');
 assert.equal(run(record(fixture(),'order_TEST1',{status:'paid',amount_paid:10000,amount_due:0,attempts:1})),'awaiting_confirmation');
 assert.equal(run(record(fixture(),'order_TEST1',{status:'attempted',amount_paid:5000,amount_due:5000,attempts:1})),'awaiting_confirmation');
});
test('signed Checkout callback is not payment truth; forged/cross-order denied and webhook controls state',()=>{
 let s=reservePaymentLaunch(access(),hash(11),hash(55),now+4);s=finishPaymentLaunch(s,hash(11),hash(55),record(s),now+5);
 err(()=>recordPaymentHint(s,hash(11),{...callback(),signature:'0'.repeat(64)},secret,now+6),'CHECKOUT_CALLBACK_INVALID');
 err(()=>recordPaymentHint(s,hash(11),callback('order_TEST2','pay_TEST2'),secret,now+6),'CHECKOUT_CALLBACK_INVALID');
 s=recordPaymentHint(s,hash(11),callback(),secret,now+6);
 assert.equal(paymentView(s,hash(11),now+7).status,'awaiting_confirmation');
 assert.equal(s.paymentEvidence,undefined);assert.equal(s.checkoutOrderClaims,undefined);assert.equal(s.customerProjects,undefined);assert.equal(s.ledgers,undefined);
 s=capture(s);assert.equal(paymentView(s,hash(11),now+8).status,'payment_confirmed');
 err(()=>reservePaymentLaunch(s,hash(11),hash(56),now+9),'PAYMENT_ALREADY_RECORDED');
 const refunded=reconcileProviderPayment(s,{kind:'refund',paymentId:'pay_TEST1',refundId:'rfnd_TEST1'},{id:'pay_TEST1',order_id:'order_TEST1',currency:'INR',amount:10000,amount_refunded:10000,status:'refunded'},{id:'rfnd_TEST1',payment_id:'pay_TEST1',currency:'INR',amount:10000,status:'processed'});
 assert.equal(paymentView(refunded,hash(11),now+9).status,'payment_refunded');
 assert.equal(paymentView(s,hash(11),now+9).status,'payment_confirmed'); // input unchanged
});
test('webhook race wins over SDK preparation; evidence never modified by preparation',()=>{
 let s=reservePaymentLaunch(access(),hash(11),hash(55),now+4);const prior=s;
 s=capture(s);assert.equal(finishPaymentLaunch(s,hash(11),hash(55),record(prior),now+5),s);
 assert.equal(paymentCheckoutOptions(s,hash(11),hash(55),keyId,now+5).status,'payment_confirmed');
});
const response=()=>({headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v},status(n){this.code=n;return this},json(x){this.body=x;return this}});
function provider(initial){
 let s=initial,queue=Promise.resolve(),calls=[];
 return {calls,state:()=>s,read:async()=>s,verify:async t=>t==='founderJwt'?ownerToken:Promise.reject(new Error('invalid')),
  atomic:f=>{const p=queue.then(()=>s=f(s));queue=p.catch(()=>{});return p},rate:async(...a)=>calls.push(a)};
}
const req=(b,{owner=false,cookie,host,origin,auth}={})=>({method:'POST',query:{},headers:{host:host??(owner?'portal.example.test':'payment.example.test'),origin:origin??(owner?env.DR_OS_V3_GUEST_ORIGIN:env.DR_OS_V3_GUEST_PAYMENT_ORIGIN),'content-type':'application/json',...(cookie?{cookie}:{}),...(auth?{authorization:'Bearer '+auth}:{})},body:b});
test('disabled/live key/same private hostname gates do not initialize provider; wrong origin/host and arbitrary fields denied',async()=>{
 let called=0;const getProvider=async()=>{called++;return provider(fixture())};
 for(const e of [{...env,DR_OS_V3_GUEST_PAYMENT_ENABLED:'0'},{...env,DR_RAZORPAY_KEY_ID:'rzp_live_bad'},{...env,DR_OS_V3_GUEST_PAYMENT_ORIGIN:env.DR_OS_V3_GUEST_ORIGIN}]){
  const h=guestPaymentHandler({env:e,getProvider});const r=response();await h(req({action:'exchange',token:raw(1)}),r);assert.equal(r.code,503);
 }
 assert.equal(called,0);
 const h=guestPaymentHandler({env,getProvider});
 for(const options of [{host:'portal.example.test'},{origin:'https://portal.example.test'}]){
  const r=response();await h(req({action:'exchange',token:raw(1)},options),r);assert.equal(r.code,403);
 }
 const tampered=response();await h(req({action:'prepare',amountPaise:1}),tampered);assert.equal(tampered.code,400);assert.equal(called,0);
});
test('actual guest HTTP endpoints: owner issue isolated link, exchange scoped cookie, concurrent prepare only one read, callback no success and logout denial',async()=>{
 const p=provider(fixture());let n=60,reads=0;
 const h=guestPaymentHandler({env,getProvider:async()=>p,now:()=>now+5,generate:()=>raw(++n),fetchOrder:async id=>{reads++;return record(p.state(),id)},fetchAttempts:async()=>{throw new Error('not attempted')}});
 const issue=response();await h(req({action:'issue',orderId:'order_TEST1'},{owner:true,auth:'founderJwt'}),issue);
 assert.equal(issue.code,201);assert.ok(issue.body.url.startsWith(env.DR_OS_V3_GUEST_PAYMENT_ORIGIN+'/guest-payment.html#'));assert.ok(!issue.body.url.includes('?'));
 const rawLink=issue.body.url.split('#')[1],exchange=response();await h(req({action:'exchange',token:rawLink}),exchange);assert.equal(exchange.code,200);
 assert.match(exchange.headers['set-cookie'],/^__Host-digirise_payment=.*; Path=\/; HttpOnly; Secure; SameSite=Strict;/);
 assert.equal(exchange.headers['cache-control'],'private, no-store, max-age=0');assert.ok(!JSON.stringify(p.state()).includes(rawLink));
 const cookie=exchange.headers['set-cookie'].split(';')[0],get=async query=>{const r=response();await h({method:'GET',query,headers:{host:'payment.example.test',cookie}},r);return r};
 assert.equal((await get({action:'status'})).body.status,'checkout_ready');
 assert.equal((await get({action:'status',orderId:'order_TEST2'})).code,400);
 const a=response(),b=response();await Promise.all([h(req({action:'prepare'},{cookie}),a),h(req({action:'prepare'},{cookie}),b)]);
 assert.deepEqual([a.code,b.code].sort(),[200,409]);assert.equal(reads,1);assert.ok([a,b].some(x=>x.body.status==='checkout_prepared'&&x.body.amountPaise===10000));
 const cb=response();await h(req({action:'callback',...callback()},{cookie}),cb);assert.equal(cb.code,200);assert.equal(cb.body.status,'awaiting_confirmation');assert.equal(p.state().paymentEvidence,undefined);
 const forged=response();await h(req({action:'callback',...callback(),signature:'0'.repeat(64)},{cookie}),forged);assert.equal(forged.code,400);
 const replay=response();await h(req({action:'exchange',token:rawLink}),replay);assert.equal(replay.code,401);
 const end=response();await h(req({action:'logout'},{cookie}),end);assert.equal(end.code,200);assert.match(end.headers['set-cookie'],/Max-Age=0/);assert.equal((await get({action:'status'})).code,401);
});
test('read-only provider attempts adapter accepts test key, fixed URL, no redirect and strips PII',async()=>{
 let calls=0;const info=await fetchTestAttempts({keyId,secret,orderId:'order_TEST1',fetcher:async(url,opt)=>{
  calls++;assert.equal(url,'https://api.razorpay.com/v1/orders/order_TEST1/payments');assert.equal(opt.method,'GET');assert.equal(opt.redirect,'error');
  return new Response(JSON.stringify({entity:'collection',count:1,items:[{id:'pay_FAIL',order_id:'order_TEST1',amount:10000,currency:'INR',status:'failed',captured:false,email:'synthetic@example.test',contact:'synthetic'}]}));
 }});
 assert.equal(calls,1);assert.ok(!JSON.stringify(info).includes('synthetic'));
 await assert.rejects(fetchTestAttempts({keyId:'rzp_live_fixture',secret,orderId:'order_TEST1',fetcher:async()=>{calls++}}));assert.equal(calls,1);
});
