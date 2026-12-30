// Loopback-only synthetic HTTPS server executing the actual guest HTTP handler.
// Never use as application hosting or with real data/keys.
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {guestHandler} from '../server/guest-http.mjs';
import {hashGuestToken,issueGuestGrant,onboardGuestProject,projectIdFor} from '../server/guest-access.mjs';
const now=Date.now(), raw=n=>Buffer.alloc(32,n).toString('base64url'), founder={role:'founder',uid:'F1',recent:true};
const origin='https://127.0.0.1:'+process.argv[4];
const env={DR_OS_V3_GUEST_ENABLED:'1',DR_OS_V3_GUEST_DRIVE_ENABLED:'1',DR_OS_V3_GUEST_ORIGIN:origin,DR_FIREBASE_PROJECT_ID:'demo-guest-fixture',DR_OS_V3_STAGING_PROJECT_ID:'demo-guest-fixture',DR_FOUNDER_UID:'F1'};
let state={schemaVersion:1,enabled:true,migrationAccepted:true,guestAccess:{enabled:true},checkoutOrders:{},checkoutOrderClaims:{},paymentEvidence:{}};
const bytes=Buffer.from('%PDF-1.7\n%synthetic fixture');
for(let n=1;n<=2;n++){
 const orderId='order_TEST'+n,paymentId='pay_TEST'+n,projectId=projectIdFor(orderId),customerId='C'+n;
 state.checkoutOrders[orderId]={quoteId:'Q'+n,quoteRevision:1,customerId,leadReference:'lead_'+n,scopeVersion:'scope',attribution:'none',commissionBps:0,provider:'razorpay_test',currency:'INR',amountPaise:10000,approvedBy:'F1',approvedAt:now-1000,milestones:[{id:'m1',label:'Approved scope '+n}]};
 state.checkoutOrderClaims[orderId]=paymentId;
 state.paymentEvidence[paymentId]={status:'verified',paymentId,attribution:'none',currency:'INR',amountPaise:10000};
 state=onboardGuestProject(state,founder,orderId,now);
 state.customerProjects[projectId].documents['doc'+n]={id:'doc'+n,projectId,customerId,title:'Approved invoice '+n,kind:'invoice',active:true,approved:true,driveFileId:'driveSynthetic'+n,mimeType:'application/pdf',byteLength:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
 state=issueGuestGrant(state,founder,projectId,hashGuestToken(raw(n)),now);
}
const provider={read:async()=>state,atomic:async f=>state=f(state),rate:async()=>{},verify:async()=>{throw Error('fixture no founder HTTP')}};
const handler=guestHandler({env,getProvider:async()=>provider,getPdf:async()=>bytes});
const allowed={'/guest.html':'guest.html','/css/identity.css':'css/identity.css','/css/guest-access.css':'css/guest-access.css','/js/guest.mjs':'js/guest.mjs'};
const server=https.createServer({key:readFileSync(process.argv[2]),cert:readFileSync(process.argv[3])},async(req,res)=>{
 const url=new URL(req.url,origin);
 if(url.pathname==='/api/guest'){
  const chunks=[];for await(const c of req)chunks.push(c);
  req.query=Object.fromEntries(url.searchParams);req.body=Buffer.concat(chunks).toString('utf8');
  res.status=function(n){res.statusCode=n;return res};res.json=x=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x));return res};res.send=x=>{res.end(x);return res};
  await handler(req,res);return;
 }
 const file=allowed[url.pathname];if(!file){res.statusCode=404;res.end();return}
 if(file.endsWith('.html')){
  const headers=JSON.parse(readFileSync('vercel.json','utf8')).headers.find(x=>x.source==='/guest.html').headers;
  for(const h of headers)res.setHeader(h.key,h.value)
 }
 res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript');res.end(readFileSync(file));
});
server.listen(Number(process.argv[4]),'127.0.0.1',()=>console.log('ready'));
