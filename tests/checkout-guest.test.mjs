import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reserveCheckout,checkoutAttempt,finishCheckout,holdCheckout,checkoutResult,validateApprovedQuote} from '../server/checkout-intent.mjs';
import {checkoutHandler} from '../server/checkout-http.mjs';
import {createTestOrder} from '../server/checkout-razorpay.mjs';
import {reconcileProviderPayment} from '../server/razorpay-evidence.mjs';
import {onboardGuestProject,projectIdFor,hashGuestToken,issueGuestGrant,exchangeGuestGrant,guestView,guestDocument,revokeGuestAccess,logoutGuest,consumeGuestRate,founderProjectView,advanceGuestProject,reviewProjectDocument,publishProjectDocument,withdrawProjectDocument,autoOnboardCapturedOrder,manageProjectOperations} from '../server/guest-access.mjs';
import {guestHandler} from '../server/guest-http.mjs';
import {readGuestPdf,inspectGuestPdf} from '../server/guest-drive.mjs';
const NOW=Date.now(), founder={role:'founder',uid:'F1',recent:true},partner={role:'partner',uid:'A1',recent:true};
const fixture=()=>({
 schemaVersion:1,enabled:true,migrationAccepted:true,checkoutEnabled:true,guestAccess:{enabled:true},
 members:{A1:{active:true,partnerId:'P1'},A2:{active:true,partnerId:'P2'}},
 business:{enabled:true,deals:{D1:{partnerId:'P1'},D2:{partnerId:'P2'}}},
 checkoutQuotes:{
  Q1:{id:'Q1',revision:1,status:'approved',customerId:'C1',leadReference:'lead_1',catalogVersion:'catalog1',contractVersion:'contract1',scopeVersion:'scope1',termsVersion:'terms1',dealId:'D1',partnerId:'P1',attribution:'partner',approvedBy:'F1',approvedAt:NOW-1000,expiresAt:NOW+3600000,currency:'INR',amountPaise:2999900,commissionBps:1000,commissionRefundPolicy:'manual_review_v1',milestones:[{id:'Scope',label:'Scope approval'}]},
  Q2:{id:'Q2',revision:1,status:'approved',customerId:'C2',leadReference:'lead_2',catalogVersion:'catalog1',contractVersion:'contract2',scopeVersion:'scope2',termsVersion:'terms1',dealId:'D2',partnerId:'P2',attribution:'partner',approvedBy:'F1',approvedAt:NOW-1000,expiresAt:NOW+3600000,currency:'INR',amountPaise:1000000,commissionBps:1500,commissionRefundPolicy:'manual_review_v1',milestones:[{id:'Launch',label:'Approved launch'}]}
 }
});
const cmd=(quoteId='Q1')=>({quoteId,revision:1}),err=(f,c)=>assert.throws(f,e=>e.code===c),raw=n=>Buffer.alloc(32,n).toString('base64url'),hash=n=>hashGuestToken(raw(n));
const record=(a,n=1)=>({id:'order_TEST'+n,entity:'order',status:'created',currency:'INR',amount:a.quote.amountPaise,amount_paid:0,amount_due:a.quote.amountPaise,receipt:a.receipt});
function place(s,n){
 const q='Q'+n;s=reserveCheckout(s,founder,cmd(q),'nonce'+n,NOW);
 const a=checkoutAttempt(s,q);return finishCheckout(s,q,'nonce'+n,record(a,n),NOW+1);
}
function paid(s,n){
 s=place(s,n);const event={kind:'capture',paymentId:'pay_TEST'+n};
 const amount=s.checkoutOrders['order_TEST'+n].amountPaise;
 return reconcileProviderPayment(s,event,{id:event.paymentId,order_id:'order_TEST'+n,currency:'INR',amount,amount_refunded:0,status:'captured',captured:true});
}
const pid=n=>projectIdFor('order_TEST'+n);
function guestFixture(){
 let s=paid(paid(fixture(),1),2);
 s=onboardGuestProject(s,founder,'order_TEST1',NOW+2);s=onboardGuestProject(s,founder,'order_TEST2',NOW+2);
 const bytes=Buffer.from('%PDF-1.7\n%synthetic document only');
 const doc={id:'DOC1',projectId:pid(1),customerId:'C1',title:'Approved proposal',kind:'proposal',approved:true,active:true,driveFileId:'driveSynthetic1',mimeType:'application/pdf',byteLength:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
 s.customerProjects[pid(1)].documents={DOC1:doc};
 s.customerProjects[pid(2)].documents={DOC2:{...doc,id:'DOC2',projectId:pid(2),customerId:'C2',driveFileId:'driveSynthetic2'}};
 return {state:s,bytes,doc};
}
test('checkout request accepts only server-approved quote identity/revision; partner and amount tampering denied',()=>{
 let s=fixture();err(()=>reserveCheckout(s,partner,cmd(),'n',NOW),'ROLE_FORBIDDEN');
 err(()=>reserveCheckout(s,{...founder,recent:false},cmd(),'n',NOW),'RECENT_AUTH_REQUIRED');
 err(()=>reserveCheckout(s,founder,{...cmd(),amount:1},'n',NOW),'INVALID_CHECKOUT_COMMAND');
 err(()=>reserveCheckout(s,founder,cmd(),'n',NOW+3600001),'APPROVED_QUOTE_REQUIRED');
 s.checkoutQuotes.Q1.status='draft';err(()=>reserveCheckout(s,founder,cmd(),'n',NOW),'APPROVED_QUOTE_REQUIRED');
});
test('immutable provider mapping; retries preserve exact receipt, amount and historical quote',()=>{
 const original=fixture();let s=reserveCheckout(original,founder,cmd(),'nonce1',NOW);
 assert.notEqual(s,original);assert.equal(s.checkoutAttempts[Object.keys(s.checkoutAttempts)[0]].receipt.length,35);
 const a=checkoutAttempt(s,'Q1');assert.equal(reserveCheckout(s,founder,cmd(),'nonce2',NOW+1),s);
 err(()=>finishCheckout(s,'Q1','nonce2',record(a),NOW),'CHECKOUT_ATTEMPT_CONFLICT');
 err(()=>finishCheckout(s,'Q1','nonce1',{...record(a),amount:1},NOW),'PROVIDER_ORDER_MISMATCH');
 const changed=structuredClone(s);changed.checkoutQuotes.Q1.scopeVersion='changed';err(()=>finishCheckout(changed,'Q1','nonce1',record(a),NOW),'QUOTE_CHANGED_REVIEW_REQUIRED');
 s=finishCheckout(s,'Q1','nonce1',record(a),NOW+1);
 assert.deepEqual(checkoutResult(s,'Q1',NOW+2),{status:'order_created_test',orderId:'order_TEST1',amountPaise:2999900,currency:'INR'});
 assert.equal(s.checkoutOrders.order_TEST1.contractVersion,'contract1');
 assert.deepEqual(s.checkoutOrders.order_TEST1.milestones,[{id:'Scope',label:'Scope approval'}]);
 assert.equal(finishCheckout(s,'Q1','nonce1',record(a),NOW+3),s);
 assert.equal(checkoutResult(s,'Q1',NOW+3600001).status,'quote_expired_review_required');
});
test('uncertain order enters manual reconciliation hold; exact retry never resets attempt',()=>{
 let s=reserveCheckout(fixture(),founder,cmd(),'nonce1',NOW);
 s=holdCheckout(s,'Q1','nonce1',NOW+1);assert.equal(checkoutAttempt(s,'Q1').status,'reconciliation_required');
 assert.equal(reserveCheckout(s,founder,cmd(),'nonce2',NOW+2),s);
 assert.equal(checkoutResult(s,'Q1',NOW+2).status,'reconciliation_required');
});
const testEnv={DR_OS_V3_CHECKOUT_ENABLED:'1',DR_OS_V3_GUEST_ENABLED:'1',DR_OS_V3_GUEST_DRIVE_ENABLED:'1',DR_OS_V3_GUEST_ORIGIN:'https://staging.example.test',DR_FIREBASE_PROJECT_ID:'staging',DR_OS_V3_STAGING_PROJECT_ID:'staging',DR_FOUNDER_UID:'F1',DR_RAZORPAY_KEY_ID:'rzp_test_fixture',DR_RAZORPAY_KEY_SECRET:'fixture_not_a_secret',DR_RAZORPAY_WEBHOOK_SECRET:'fixture_not_a_secret'};
const founderToken={uid:'F1',role:'founder',email_verified:true,auth_time:NOW/1000,firebase:{sign_in_provider:'password',sign_in_second_factor:'totp'}};
const response=()=>({headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v},status(n){this.code=n;return this},json(x){this.body=x;return this},send(x){this.body=x;return this}});
function mockProvider(initial){
 let state=initial,queue=Promise.resolve();const calls=[];return {calls,state:()=>state,read:async()=>state,verify:async x=>x==='founderJwt'?founderToken:x==='partnerJwt'?{...founderToken,uid:'A1',role:'partner'}:Promise.reject(new Error('invalid')),
 atomic:fn=>{const next=queue.then(()=>state=fn(state));queue=next.catch(()=>{});return next},
 rate:async(...args)=>calls.push(args)};
}
const checkoutReq=(body=cmd(),auth='founderJwt')=>({method:'POST',headers:{authorization:'Bearer '+auth,'content-type':'application/json'},body});
test('checkout actual HTTP handler serializes concurrent duplicates and never repeats uncertain network send',async()=>{
 const p=mockProvider(fixture());let calls=0,nonce=0;
 const h=checkoutHandler({env:testEnv,getProvider:async()=>p,now:()=>NOW+5,makeNonce:()=>String(++nonce),createOrder:async()=>{calls++;throw new Error('unknown provider response')}});
 const [a,b]=[response(),response()];await Promise.all([h(checkoutReq(),a),h(checkoutReq(),b)]);
 assert.equal(a.code,202);assert.equal(b.code,202);assert.equal(calls,1);
 const retry=response();await h(checkoutReq(),retry);assert.equal(retry.code,202);assert.equal(calls,1);
 const denied=response();await h(checkoutReq(cmd(),'partnerJwt'),denied);assert.equal(denied.code,403);assert.equal(calls,1);
});
test('checkout adapter only creates test order with server amount and no PII; successful mapping integrates existing reconciliation',async()=>{
 let called=0;const p=mockProvider(fixture());
 const h=checkoutHandler({env:testEnv,getProvider:async()=>p,now:()=>NOW+1,createOrder:a=>createTestOrder({keyId:'rzp_test_fixture',secret:'fixture_not_real',attempt:a,fetcher:async(url,opts)=>{
  called++;assert.equal(url,'https://api.razorpay.com/v1/orders');
  assert.deepEqual(JSON.parse(opts.body),{amount:2999900,currency:'INR',receipt:a.receipt,partial_payment:false});
  assert.equal(opts.redirect,'error');return new Response(JSON.stringify(record(a)));
 }})});
 const r=response();await h(checkoutReq(),r);assert.equal(r.code,201);assert.equal(called,1);
 const next=reconcileProviderPayment(p.state(),{kind:'capture',paymentId:'pay_TEST1'},{id:'pay_TEST1',order_id:r.body.orderId,currency:'INR',amount:2999900,amount_refunded:0,status:'captured',captured:true});
 assert.equal(next.paymentEvidence.pay_TEST1.status,'verified');
 let blocked=false;await assert.rejects(createTestOrder({keyId:'rzp_live_fixture',secret:'fixture_not_real',attempt:checkoutAttempt(p.state(),'Q1'),fetcher:async()=>{blocked=true}}));assert.equal(blocked,false);
});
test('onboarding creates exactly one project only after verified capture; no invented progress',()=>{
 const unpaid=place(fixture(),1);err(()=>onboardGuestProject(unpaid,founder,'order_TEST1',NOW+2),'GUEST_ACCESS_REQUIRED');
 let s=paid(fixture(),1);err(()=>onboardGuestProject(s,partner,'order_TEST1',NOW+2),'ROLE_FORBIDDEN');
 s=onboardGuestProject(s,founder,'order_TEST1',NOW+2);assert.equal(onboardGuestProject(s,founder,'order_TEST1',NOW+3),s);
 assert.equal(s.customerProjects[pid(1)].status,'confirmed');assert.equal(s.customerProjects[pid(1)].milestones[0].status,'pending');
 assert.equal(s.customerProjects[pid(1)].assignedPartnerId,null);assert.equal(Object.keys(s.customerProjects).length,1);
});
test('guest grant one-time exchange, isolated views/downloads, revoked, expired and refund denial',()=>{
 let {state:s}=guestFixture();s=issueGuestGrant(s,founder,pid(1),hash(1),NOW+10);s=issueGuestGrant(s,founder,pid(2),hash(2),NOW+10);
 s=exchangeGuestGrant(s,hash(1),hash(3),NOW+11);s=exchangeGuestGrant(s,hash(2),hash(4),NOW+11);
 err(()=>exchangeGuestGrant(s,hash(1),hash(5),NOW+12),'GUEST_ACCESS_REQUIRED');
 const a=guestView(s,hash(3),NOW+12),b=guestView(s,hash(4),NOW+12);
 assert.equal(a.orderReference,'order_TEST1');assert.equal(b.orderReference,'order_TEST2');
 assert.deepEqual(a.documents,[{id:'DOC1',title:'Approved proposal',kind:'proposal'}]);assert.ok(!JSON.stringify(a).includes('driveSynthetic1'));
 err(()=>guestDocument(s,hash(3),'DOC2',NOW+12),'DOCUMENT_UNAVAILABLE');
 assert.equal(guestDocument(s,hash(3),'DOC1',NOW+12).fileId,'driveSynthetic1');
 assert.ok(!JSON.stringify(s).includes(raw(1)));assert.ok(!JSON.stringify(s).includes(raw(3)));
 const refunded=structuredClone(s);refunded.paymentEvidence.pay_TEST1.status='disputed';err(()=>guestView(refunded,hash(3),NOW+12),'GUEST_ACCESS_REQUIRED');
 const partial=structuredClone(s);partial.paymentEvidence.pay_TEST1.refundReconciledPaise=1;err(()=>guestView(partial,hash(3),NOW+12),'GUEST_ACCESS_REQUIRED');
 const revoked=revokeGuestAccess(s,founder,pid(1),NOW+13);err(()=>guestView(revoked,hash(3),NOW+14),'GUEST_ACCESS_REQUIRED');assert.equal(guestView(revoked,hash(4),NOW+14).orderReference,'order_TEST2');
 const ended=logoutGuest(s,hash(3),NOW+14);err(()=>guestView(ended,hash(3),NOW+15),'GUEST_ACCESS_REQUIRED');
 err(()=>guestView(s,hash(4),NOW+12*3600000+12),'GUEST_ACCESS_REQUIRED');
 const expired=issueGuestGrant(s,founder,pid(2),hash(6),NOW+20);err(()=>exchangeGuestGrant(expired,hash(6),hash(7),NOW+20+900001),'GUEST_ACCESS_REQUIRED');
});
const guestReq=(body,extra={})=>({method:'POST',query:{},headers:{'content-type':'application/json',origin:testEnv.DR_OS_V3_GUEST_ORIGIN,...extra},body});
test('guest actual HTTP handler denies foreign origin, raw URL token, replay and cross-project access; cookies are scoped and no-store',async()=>{
 const x=guestFixture(),p=mockProvider(x.state);let n=10;
 const h=guestHandler({env:testEnv,getProvider:async()=>p,now:()=>NOW+50,generate:()=>raw(++n),getPdf:async()=>x.bytes});
 const issue=response();await h(guestReq({action:'issue',projectId:pid(1)},{authorization:'Bearer founderJwt'}),issue);
 assert.equal(issue.code,201);const link=issue.body.path.split('#')[1];assert.ok(!JSON.stringify(p.state()).includes(link));
 const denied=response();await h(guestReq({action:'exchange',token:link},{origin:'https://other.test'}),denied);assert.equal(denied.code,403);
 const queryToken=response();await h({method:'GET',query:{action:'status',token:link},headers:{}},queryToken);assert.equal(queryToken.code,400);
 const accepted=response();await h(guestReq({action:'exchange',token:link}),accepted);assert.equal(accepted.code,200);
 assert.match(accepted.headers['set-cookie'],/^__Host-digirise_guest=.*; Path=\/; HttpOnly; Secure; SameSite=Strict;/);
 assert.equal(accepted.headers['cache-control'],'private, no-store, max-age=0');assert.equal(accepted.headers['referrer-policy'],'no-referrer');
 const cookie=accepted.headers['set-cookie'].split(';')[0],replay=response();await h(guestReq({action:'exchange',token:link}),replay);assert.equal(replay.code,401);
 const get=async q=>{const r=response();await h({method:'GET',query:q,headers:{cookie}},r);return r};
 const view=await get({action:'status'});assert.equal(view.code,200);assert.equal(view.body.orderReference,'order_TEST1');
 assert.equal((await get({action:'status',projectId:pid(2)})).code,400);assert.equal((await get({action:'document',documentId:'DOC2'})).code,404);
 const doc=await get({action:'document',documentId:'DOC1'});assert.equal(doc.code,200);assert.equal(doc.headers['content-disposition'],'attachment; filename="DigiRise-document.pdf"');assert.deepEqual(doc.body,x.bytes);
 const logout=response();await h(guestReq({action:'logout'},{cookie}),logout);assert.equal(logout.code,200);assert.match(logout.headers['set-cookie'],/Max-Age=0/);assert.equal((await get({action:'status'})).code,401);
});
test('Drive adapter validates private file permission, MIME, byte size, approved digest and no redirects',async()=>{
 const x=guestFixture(),doc={fileId:x.doc.driveFileId,mimeType:x.doc.mimeType,sha256:x.doc.sha256,byteLength:x.doc.byteLength};
 const meta={id:doc.fileId,mimeType:'application/pdf',size:String(doc.byteLength),trashed:false,capabilities:{canDownload:true},permissions:[{type:'user',role:'owner'}]};
 let calls=0;
 const fetcher=async(url,opts)=>{calls++;assert.ok(url.startsWith('https://www.googleapis.com/drive/v3/files/'));assert.equal(opts.redirect,'error');return url.includes('alt=media')?new Response(x.bytes,{headers:{'Content-Type':'application/pdf'}}):new Response(JSON.stringify(meta))};
 assert.deepEqual(await readGuestPdf({credential:'fixture_token_not_real',doc,fetcher}),x.bytes);assert.equal(calls,2);
 meta.permissions.push({type:'anyone',role:'reader'});await assert.rejects(readGuestPdf({credential:'fixture_token_not_real',doc,fetcher}));assert.equal(calls,3);meta.permissions.pop();
 await assert.rejects(readGuestPdf({credential:'fixture_token_not_real',doc:{...doc,sha256:'0'.repeat(64)},fetcher}));
});
test('global staging rate budget is bounded, fixed-window and rejects overflow',()=>{
 let s=consumeGuestRate(null,NOW,2);s=consumeGuestRate(s,NOW,2);err(()=>consumeGuestRate(s,NOW,2),'TRY_LATER');assert.equal(consumeGuestRate(s,NOW+60000,2).count,1);
});
test('direct/unattributed approved checkout explicitly excludes commission and partner references',()=>{
 const s=fixture(),q=s.checkoutQuotes.Q1;
 delete q.partnerId;delete q.dealId;q.attribution='none';q.commissionBps=0;
 const malformed=structuredClone(s);malformed.checkoutQuotes.Q1.commissionBps=100;err(()=>reserveCheckout(malformed,founder,cmd(),'n',NOW),'APPROVED_QUOTE_REQUIRED');
 const state=place(s,1),o=state.checkoutOrders.order_TEST1;
 assert.equal(o.attribution,'none');assert.equal(o.commissionBps,0);assert.equal(Object.hasOwn(o,'partnerId'),false);assert.equal(Object.hasOwn(o,'dealId'),false);
});
test('owner can reconcile a timed-out order using only verified provider order, no second POST or mismatched receipt',async()=>{
 const p=mockProvider(fixture());let creates=0,reads=0,valid=false;
 const h=checkoutHandler({env:testEnv,getProvider:async()=>p,now:()=>NOW+5,createOrder:async()=>{creates++;throw new Error('provider timeout')},fetchOrder:async id=>{
  reads++;assert.equal(id,'order_TEST1');const a=checkoutAttempt(p.state(),'Q1');return {...record(a),receipt:valid?a.receipt:'incorrect'};
 }});
 const initial=response();await h(checkoutReq(),initial);assert.equal(initial.code,202);
 const recover={...cmd(),providerOrderId:'order_TEST1'},bad=response();await h(checkoutReq(recover),bad);assert.equal(bad.code,409);
 assert.equal(checkoutAttempt(p.state(),'Q1').status,'reconciliation_required');
 valid=true;const good=response();await h(checkoutReq(recover),good);assert.equal(good.code,200);assert.equal(good.body.orderId,'order_TEST1');assert.equal(good.body.amountPaise,2999900);
 const retry=response();await h(checkoutReq(recover),retry);assert.equal(retry.code,200);assert.equal(creates,1);assert.equal(reads,2);
});
test('direct paid guest can onboard with no partner ledger; stale refund reporting blocks status',()=>{
 let s=fixture();const q=s.checkoutQuotes.Q1;delete q.partnerId;delete q.dealId;q.attribution='none';q.commissionBps=0;
 s=place(s,1);s.checkoutOrderClaims={order_TEST1:'pay_TEST1'};
 s.paymentEvidence={pay_TEST1:{paymentId:'pay_TEST1',orderId:'order_TEST1',attribution:'none',amountPaise:2999900,currency:'INR',status:'verified'}};
 s=onboardGuestProject(s,founder,'order_TEST1',NOW+2);s=issueGuestGrant(s,founder,pid(1),hash(1),NOW+3);s=exchangeGuestGrant(s,hash(1),hash(2),NOW+4);
 assert.equal(guestView(s,hash(2),NOW+5).orderReference,'order_TEST1');assert.equal(s.ledgers,undefined);
 const stale=structuredClone(s);stale.paymentEvidence.pay_TEST1.refundReportedPaise=1;err(()=>guestView(stale,hash(2),NOW+5),'GUEST_ACCESS_REQUIRED');
});

test('founder project progress is verified, revision-bound, audited and visible only to authorized guest',()=>{
 let s=paid(fixture(),1);assert.equal(founderProjectView(s,founder,'order_TEST1').status,'not_onboarded');
 err(()=>founderProjectView(s,partner,'order_TEST1'),'ROLE_FORBIDDEN');
 s=onboardGuestProject(s,founder,'order_TEST1',NOW+2);
 const c={action:'milestone',orderId:'order_TEST1',expectedRevision:0,milestoneId:'Scope',status:'in_progress'};
 err(()=>advanceGuestProject(s,partner,c,NOW+3),'ROLE_FORBIDDEN');
 err(()=>advanceGuestProject(s,founder,{...c,status:'completed'},NOW+3),'INVALID_PROJECT_TRANSITION');
 err(()=>advanceGuestProject(s,founder,{action:'projectStatus',orderId:'order_TEST1',expectedRevision:0,status:'delivered'},NOW+3),'INVALID_PROJECT_TRANSITION');
 s=advanceGuestProject(s,founder,c,NOW+3);
 err(()=>advanceGuestProject(s,founder,c,NOW+4),'PROJECT_REVIEW_CHANGED');
 s=advanceGuestProject(s,founder,{...c,expectedRevision:1,status:'completed'},NOW+4);
 s=advanceGuestProject(s,founder,{action:'projectStatus',orderId:'order_TEST1',expectedRevision:2,status:'delivered'},NOW+5);
 const view=founderProjectView(s,founder,'order_TEST1');assert.equal(view.status,'delivered');assert.equal(view.revision,3);
 assert.equal(s.customerProjects[pid(1)].progressAudit['3'].actor,'F1');
 s=issueGuestGrant(s,founder,pid(1),hash(1),NOW+6);s=exchangeGuestGrant(s,hash(1),hash(2),NOW+7);
 assert.equal(guestView(s,hash(2),NOW+8).milestones[0].status,'completed');
 assert.equal(guestView(s,hash(2),NOW+8).status,'delivered');
 const disputed=structuredClone(s);disputed.paymentEvidence.pay_TEST1.status='disputed';
 err(()=>advanceGuestProject(disputed,founder,{action:'projectStatus',orderId:'order_TEST1',expectedRevision:3,status:'closed'},NOW+9),'GUEST_ACCESS_REQUIRED');
});
test('project HTTP controls require founder and reject stale revisions',async()=>{
 const p=mockProvider(paid(fixture(),1)),h=guestHandler({env:testEnv,getProvider:async()=>p,now:()=>NOW+20});
 const send=async(body,token='founderJwt')=>{const r=response();await h(guestReq(body,{authorization:'Bearer '+token}),r);return r};
 assert.equal((await send({action:'review',orderId:'order_TEST1'},'partnerJwt')).code,403);
 assert.equal((await send({action:'onboard',orderId:'order_TEST1'})).code,200);
 const c={action:'milestone',orderId:'order_TEST1',expectedRevision:0,milestoneId:'Scope',status:'in_progress'};
 assert.equal((await send(c)).code,200);assert.equal((await send(c)).code,409);
 assert.equal((await send({action:'review',orderId:'order_TEST1'})).body.revision,1);
});

test('document publication is explicit, revision-bound, verified-byte-bound, globally single-project and withdrawable',()=>{
 let s=paid(paid(fixture(),1),2);s=onboardGuestProject(s,founder,'order_TEST1',NOW+2);s=onboardGuestProject(s,founder,'order_TEST2',NOW+2);
 const c={orderId:'order_TEST1',expectedRevision:0,fileId:'privateFixture123',title:'Reviewed invoice',kind:'invoice'};
 const metadata={fileId:c.fileId,mimeType:'application/pdf',byteLength:20,sha256:'a'.repeat(64)};
 err(()=>reviewProjectDocument(s,partner,c),'ROLE_FORBIDDEN');
 assert.equal(reviewProjectDocument(s,founder,c).id,pid(1));
 err(()=>publishProjectDocument(s,founder,{...c,confirmed:true,expectedSha256:'b'.repeat(64)},metadata,NOW+3),'DOCUMENT_REVIEW_CHANGED');
 err(()=>publishProjectDocument(s,founder,{...c,confirmed:false,expectedSha256:metadata.sha256},metadata,NOW+3),'DOCUMENT_REVIEW_CHANGED');
 s=publishProjectDocument(s,founder,{...c,confirmed:true,expectedSha256:metadata.sha256},metadata,NOW+3);
 const d=founderProjectView(s,founder,'order_TEST1').documents[0];assert.equal(d.active,true);assert.equal(Object.hasOwn(d,'driveFileId'),false);
 err(()=>reviewProjectDocument(s,founder,{...c,orderId:'order_TEST2'}),'DOCUMENT_FILE_ALREADY_BOUND');
 s=issueGuestGrant(s,founder,pid(1),hash(1),NOW+4);s=exchangeGuestGrant(s,hash(1),hash(2),NOW+5);
 assert.equal(guestDocument(s,hash(2),d.id,NOW+6).sha256,metadata.sha256);
 err(()=>withdrawProjectDocument(s,founder,{orderId:'order_TEST1',expectedRevision:0,documentId:d.id},NOW+7),'PROJECT_REVIEW_CHANGED');
 s=withdrawProjectDocument(s,founder,{orderId:'order_TEST1',expectedRevision:1,documentId:d.id},NOW+7);
 assert.deepEqual(guestView(s,hash(2),NOW+8).documents,[]);
 err(()=>guestDocument(s,hash(2),d.id,NOW+8),'DOCUMENT_UNAVAILABLE');
});
test('Drive document inspection derives digest and size from bounded provider bytes',async()=>{
 const bytes=Buffer.from('%PDF-1.7\nprivate fixture'),fileId='privateFixture123';
 const meta={id:fileId,mimeType:'application/pdf',size:String(bytes.length),trashed:false,capabilities:{canDownload:true},permissions:[{type:'user',role:'owner'}]};
 const fetcher=async url=>url.includes('alt=media')?new Response(bytes,{headers:{'Content-Type':'application/pdf'}}):new Response(JSON.stringify(meta));
 const credential='fixture_token_not_real';
 const d=await inspectGuestPdf({credential,fileId,fetcher});assert.deepEqual(d,{fileId,mimeType:'application/pdf',byteLength:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
 assert.deepEqual(await readGuestPdf({credential,doc:d,fetcher}),bytes);
 meta.permissions.push({type:'domain',role:'reader'});await assert.rejects(inspectGuestPdf({credential,fileId,fetcher}));
});

test('automatic onboarding requires explicit enablement, canonical approval and independently captured evidence; replay is idempotent',()=>{
 let s=paid(fixture(),1);
 assert.equal(autoOnboardCapturedOrder(s,'order_TEST1','pay_TEST1',NOW+5),s);
 s.guestAccess.autoOnboardEnabled=true;
 assert.equal(autoOnboardCapturedOrder(s,'order_TEST1','pay_TEST1',NOW+5),s);
 s.checkoutOrders.order_TEST1.approvalSource='founder_catalog_v1';s.checkoutOrders.order_TEST1.commercialSnapshotDigest='a'.repeat(64);
 assert.equal(autoOnboardCapturedOrder(s,'order_TEST1','pay_OTHER',NOW+5),s);
 const disputed=structuredClone(s);disputed.paymentEvidence.pay_TEST1.status='disputed';
 assert.equal(autoOnboardCapturedOrder(disputed,'order_TEST1','pay_TEST1',NOW+5),disputed);
 const next=autoOnboardCapturedOrder(s,'order_TEST1','pay_TEST1',NOW+5);
 assert.equal(next.customerProjects[pid(1)].creationSource,'verified_provider_capture');
 assert.equal(next.customerProjects[pid(1)].approvedBy,'F1');assert.equal(next.customerProjects[pid(1)].assignedPartnerId,null);
 assert.equal(next.customerProjects[pid(1)].milestones[0].status,'pending');
 assert.equal(autoOnboardCapturedOrder(next,'order_TEST1','pay_TEST1',NOW+6),next);
 assert.equal(next.guestAccess.grants,undefined);assert.equal(next.ledgers,undefined);
});

test('project operational assignment and instructions are founder-approved, isolated and do not mutate financial attribution',()=>{
 let s=paid(paid(fixture(),1),2);s=onboardGuestProject(s,founder,'order_TEST1',NOW+2);s=onboardGuestProject(s,founder,'order_TEST2',NOW+2);
 const c={action:'assignProject',orderId:'order_TEST1',expectedRevision:0,partnerId:'P2',reason:'Operational delivery owner',confirmed:true};
 err(()=>manageProjectOperations(s,partner,c,NOW+3),'ROLE_FORBIDDEN');
 err(()=>manageProjectOperations(s,founder,{...c,partnerId:'P3'},NOW+3),'PARTNER_NOT_ACTIVE');
 const next=manageProjectOperations(s,founder,c,NOW+3);
 assert.equal(next.customerProjects[pid(1)].assignedPartnerId,'P2');assert.equal(next.customerProjects[pid(1)].ownerUid,'F1');
 assert.deepEqual(next.checkoutOrders,s.checkoutOrders);assert.deepEqual(next.paymentEvidence,s.paymentEvidence);
 err(()=>manageProjectOperations(next,founder,c,NOW+4),'PROJECT_REVIEW_CHANGED');
 s=manageProjectOperations(next,founder,{action:'publishInstruction',orderId:'order_TEST1',expectedRevision:1,message:'Review the approved scope with your representative.',confirmed:true},NOW+4);
 s=issueGuestGrant(s,founder,pid(1),hash(1),NOW+5);s=exchangeGuestGrant(s,hash(1),hash(2),NOW+6);
 s=issueGuestGrant(s,founder,pid(2),hash(3),NOW+5);s=exchangeGuestGrant(s,hash(3),hash(4),NOW+6);
 assert.equal(guestView(s,hash(2),NOW+7).instruction.message,'Review the approved scope with your representative.');
 assert.equal(guestView(s,hash(4),NOW+7).instruction,undefined);assert.equal(guestView(s,hash(2),NOW+7).assignedPartnerId,undefined);
 s=manageProjectOperations(s,founder,{action:'withdrawInstruction',orderId:'order_TEST1',expectedRevision:2,confirmed:true},NOW+8);
 assert.equal(guestView(s,hash(2),NOW+9).instruction,undefined);
});
