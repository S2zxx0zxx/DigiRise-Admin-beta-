// Synthetic loopback HTTPS test host. Actual payment UI and guest-payment
// handler, independently mocked provider reads/captures. Never deployed.
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {guestPaymentHandler} from '../server/guest-payment-http.mjs';
import {issuePaymentGrant} from '../server/guest-payment.mjs';
import {hashGuestToken} from '../server/guest-access.mjs';
import {reserveCheckout,checkoutAttempt,finishCheckout} from '../server/checkout-intent.mjs';
import {reconcileProviderPayment} from '../server/razorpay-evidence.mjs';
const now=Date.now(),raw=n=>Buffer.alloc(32,n).toString('base64url'),founder={role:'founder',uid:'F1',recent:true};
const port=Number(process.argv[4]),origin='https://127.0.0.1:'+port;
const env={DR_OS_V3_GUEST_PAYMENT_ENABLED:'1',DR_OS_V3_CHECKOUT_ENABLED:'1',DR_OS_V3_RAZORPAY_ENABLED:'1',DR_FIREBASE_PROJECT_ID:'demo-guest-payment',DR_OS_V3_STAGING_PROJECT_ID:'demo-guest-payment',DR_FOUNDER_UID:'F1',DR_OS_V3_GUEST_ORIGIN:'https://localhost:'+port,DR_OS_V3_GUEST_PAYMENT_ORIGIN:origin,DR_RAZORPAY_KEY_ID:'rzp_test_fixture',DR_RAZORPAY_KEY_SECRET:'fixture_checkout_signing_only',DR_RAZORPAY_WEBHOOK_SECRET:'fixture_webhook_secret_only'};
let state={schemaVersion:1,enabled:true,migrationAccepted:true,business:{enabled:true},checkoutEnabled:true,guestPayment:{enabled:true},checkoutQuotes:{}};
for(let n=1;n<=2;n++){
 const q='Q'+n;
 state.checkoutQuotes[q]={id:q,revision:1,status:'approved',customerId:'C'+n,leadReference:'lead_'+n,catalogVersion:'catalog',contractVersion:'contract',termsVersion:'terms',scopeVersion:'scope',attribution:'none',commissionBps:0,commissionRefundPolicy:'manual_review_v1',approvedBy:'F1',approvedAt:now-1000,expiresAt:now+3600000,currency:'INR',amountPaise:n*10000,milestones:[{id:'scope',label:'Scope'}]};
 state=reserveCheckout(state,founder,{quoteId:q,revision:1},'nonce'+n,now);
 const a=checkoutAttempt(state,q),id='order_TEST'+n;
 state=finishCheckout(state,q,'nonce'+n,{id,entity:'order',status:'created',currency:'INR',amount:n*10000,amount_paid:0,amount_due:n*10000,receipt:a.receipt},now+1);
 state=issuePaymentGrant(state,founder,id,hashGuestToken(raw(n)),now+2);
}
const provider={read:async()=>state,atomic:async f=>state=f(state),rate:async()=>{},verify:async()=>{throw Error('fixture no founder HTTP')}};
const handler=guestPaymentHandler({env,getProvider:async()=>provider,fetchOrder:async id=>{const o=state.checkoutOrders[id];return {id,entity:'order',status:'created',currency:'INR',amount:o.amountPaise,amount_paid:0,amount_due:o.amountPaise,receipt:o.receipt,attempts:0}},fetchAttempts:async()=>{throw Error('fixture no attempted orders')}});
const allowed={'/guest-payment.html':'guest-payment.html','/css/identity.css':'css/identity.css','/css/guest-access.css':'css/guest-access.css','/css/guest-payment.css':'css/guest-payment.css','/js/guest-payment.mjs':'js/guest-payment.mjs'};
const server=https.createServer({key:readFileSync(process.argv[2]),cert:readFileSync(process.argv[3])},async(req,res)=>{
 const url=new URL(req.url,origin);
 if(url.pathname==='/api/guest-payment'){
  const chunks=[];for await(const c of req)chunks.push(c);
  req.query=Object.fromEntries(url.searchParams);req.body=Buffer.concat(chunks).toString('utf8');
  res.status=function(n){res.statusCode=n;return res};res.json=x=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x));return res};
  await handler(req,res);return;
 }
 // Fixture-only synthetic provider authority, no real payment request.
 if(req.method==='POST'&&url.pathname==='/__fixture/capture'&&['1','2'].includes(url.searchParams.get('n'))){
  const n=Number(url.searchParams.get('n')),id='pay_TEST'+n;
  state=reconcileProviderPayment(state,{kind:'capture',paymentId:id},{id,order_id:'order_TEST'+n,currency:'INR',amount:n*10000,amount_refunded:0,status:'captured',captured:true});
  res.statusCode=204;res.end();return;
 }
 const file=allowed[url.pathname];if(!file){res.statusCode=404;res.end();return}
 if(file.endsWith('.html')){const config=JSON.parse(readFileSync('vercel.json','utf8')).headers.find(x=>x.source==='/guest-payment.html');for(const h of config.headers)res.setHeader(h.key,h.value)}
 res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript');res.end(readFileSync(file));
});
server.listen(port,'127.0.0.1',()=>console.log('ready'));
