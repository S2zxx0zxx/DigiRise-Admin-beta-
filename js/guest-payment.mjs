// No mandatory user account, private project data, analytics or client-side
// payment truth. Official Razorpay script is loaded only after an explicit
// Pay click on this isolated origin and server-validated TEST order options.
const $=id=>document.getElementById(id);
const status=$('payment-status'),summary=$('payment-summary'),open=$('open-checkout'),check=$('check-payment'),logout=$('payment-logout');
const api='/api/guest-payment';
const allowedOrder=/^order_[A-Za-z0-9]{1,128}$/;
let busy=false,activeModal=false,loggedOut=false,sequence=0,sdkPromise=null,pollTimer=null,pollCount=0,authoritative=null;
const phrases={
 checkout_ready:'Approved test order is ready. Open Razorpay when you are ready.',
 checkout_in_progress:'Checkout was opened or is being prepared. No payment is confirmed yet. Check status shortly before trying again.',
 awaiting_confirmation:'Awaiting independent provider confirmation. Do not start another payment.',
 payment_confirmed:'Test payment confirmed by independently verified provider evidence. No real money was collected.',
 payment_refunded:'The test payment has been refunded according to verified provider evidence.',
 payment_review_required:'Payment needs review. No new payment is available.',
 quote_review_required:'This order is no longer payable. Ask your DigiRise representative to review the approved quote.'
};
function clear(){
 summary.hidden=true;$('payment-reference').textContent='';$('payment-amount').textContent='';open.hidden=true;authoritative=null;
}
function stopPoll(){if(pollTimer!==null){clearTimeout(pollTimer);pollTimer=null}pollCount=0}
function controls(){
 open.disabled=busy||activeModal||loggedOut;
 check.disabled=busy||activeModal||loggedOut;
 logout.disabled=busy||activeModal||loggedOut;
}
function render(v){
 if(!v||v.testMode!==true||!allowedOrder.test(v.orderReference||'')||v.currency!=='INR'||!Number.isSafeInteger(v.amountPaise)||v.amountPaise<100||!Object.hasOwn(phrases,v.status))throw new Error('invalid');
 authoritative=v;
 $('payment-reference').textContent=v.orderReference;
 $('payment-amount').textContent=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(v.amountPaise/100);
 summary.hidden=false;open.hidden=v.status!=='checkout_ready';status.textContent=phrases[v.status];controls();
 if(['payment_confirmed','payment_refunded','payment_review_required','quote_review_required'].includes(v.status))stopPoll();
}
async function request(value){
 const res=await fetch(value?api:api+'?action=status',{method:value?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
  ...(value?{headers:{'Content-Type':'application/json'},body:JSON.stringify(value)}:{})});
 if(!res.ok){const e=new Error('request');e.status=res.status;throw e}
 return res.json();
}
function showError(e){
 clear();status.textContent=e?.status===503?'Secure test checkout is temporarily unavailable. Try later.':e?.status===429?'Too many requests. Please wait before checking again.':'This secure payment link is invalid, expired or revoked. Request a fresh link from DigiRise.';
}
async function refresh(){
 if(loggedOut)return;
 const n=++sequence;
 try{const v=await request();if(n===sequence&&!loggedOut)render(v)}
 catch(e){if(n===sequence&&!loggedOut)showError(e)}
}
function boundedPoll(){
 if(loggedOut||pollTimer!==null||pollCount>=6||!authoritative||!['awaiting_confirmation','checkout_in_progress'].includes(authoritative.status))return;
 const wait=Math.min(2000*2**pollCount,15000);pollCount++;
 pollTimer=setTimeout(async()=>{pollTimer=null;if(loggedOut)return;await refresh();boundedPoll()},wait);
}
function sdk(){
 if(!sdkPromise)sdkPromise=new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src='https://checkout.razorpay.com/v1/checkout.js';script.async=true;script.referrerPolicy='no-referrer';
  script.addEventListener('load',()=>typeof window.Razorpay==='function'?resolve(window.Razorpay):reject(new Error('sdk')),{once:true});
  script.addEventListener('error',()=>reject(new Error('sdk')),{once:true});
  document.head.append(script);
 });
 return sdkPromise;
}
function validOptions(v){
 return v?.testMode===true&&v.status==='checkout_prepared'&&/^rzp_test_[A-Za-z0-9]+$/.test(v.keyId||'')&&allowedOrder.test(v.orderReference||'')&&v.orderReference===authoritative?.orderReference&&v.amountPaise===authoritative?.amountPaise&&v.currency==='INR'&&Number.isSafeInteger(v.timeoutSeconds)&&v.timeoutSeconds>=1&&v.timeoutSeconds<=180;
}
async function openCheckout(){
 if(busy||activeModal||loggedOut||authoritative?.status!=='checkout_ready')return;
 busy=true;controls();stopPoll();status.textContent='Preparing approved test checkout…';
 try{
  const options=await request({action:'prepare'});
  if(options?.status!=='checkout_prepared'){render(options);boundedPoll();return}
  if(!validOptions(options))throw new Error('order');
  const preparedAt=performance.now(),Constructor=await sdk();if(loggedOut)return;
  const remaining=options.timeoutSeconds-Math.ceil((performance.now()-preparedAt)/1000);if(remaining<1)throw new Error('expired');
  activeModal=true;open.hidden=true;controls();
  // Payment callback is a hint only. Never render success from callback or SDK.
  // Send only the signed provider reference for authenticity checking; the
  // server independently reads its webhook-verified payment evidence.
  let callbackHandled=false;
  const modal=new Constructor({key:options.keyId,amount:options.amountPaise,currency:options.currency,order_id:options.orderReference,
   name:'DigiRise India (Test Mode)',description:'Approved test order',timeout:remaining,retry:{enabled:false},redirect:false,
   handler:async result=>{
    if(callbackHandled||loggedOut)return;callbackHandled=true;activeModal=false;controls();status.textContent='Checking signed test response. Awaiting verified provider confirmation…';
    try{
     if(result?.razorpay_order_id===options.orderReference&&/^pay_[A-Za-z0-9]{1,128}$/.test(result.razorpay_payment_id||'')&&/^[a-fA-F0-9]{64}$/.test(result.razorpay_signature||'')){
      const value=await request({action:'callback',orderId:result.razorpay_order_id,paymentId:result.razorpay_payment_id,signature:result.razorpay_signature});
      if(!loggedOut)render(value);
     }
    }catch{} // no unverified success or provider error PII displayed
    await refresh();boundedPoll();
   },
   modal:{ondismiss:async()=>{activeModal=false;controls();if(loggedOut)return;status.textContent='Checkout closed. Confirming current payment status…';await refresh();boundedPoll()}}
  });
  if(typeof modal.on==='function')modal.on('payment.failed',async()=>{if(loggedOut)return;status.textContent='The test payment attempt failed. Verify status before retrying.';});
  modal.open();status.textContent='Razorpay test checkout opened. Awaiting independently verified payment status.';
 }catch(e){
  activeModal=false;await refresh();if(authoritative?.status==='checkout_in_progress')status.textContent='Checkout could not be confirmed. Check status before retrying; no successful payment is assumed.';
 }finally{busy=false;controls()}
}
open.addEventListener('click',openCheckout);
check.addEventListener('click',async()=>{if(busy||activeModal||loggedOut)return;stopPoll();busy=true;controls();try{await refresh()}finally{busy=false;controls()}boundedPoll()});
logout.addEventListener('click',async()=>{
 if(busy||activeModal)return;loggedOut=true;++sequence;stopPoll();clear();controls();
 try{await request({action:'logout'});status.textContent='Signed out of test checkout.'}
 catch{status.textContent='Unable to confirm sign-out. Close this tab and ask DigiRise if needed.'}
});
async function start(){
 let raw=location.hash.slice(1);
 if(location.hash||location.search){try{history.replaceState(null,'',location.pathname)}catch{raw='';throw new Error('history')}}
 if(raw){
  if(!/^[A-Za-z0-9_-]{43}$/.test(raw))throw new Error('invalid');
  const value=await request({action:'exchange',token:raw});raw='';if(value?.status!=='authorized')throw new Error('invalid');
 }
 await refresh();
}
window.addEventListener('pagehide',()=>{++sequence;stopPoll();clear()});
window.addEventListener('pageshow',event=>{if(event.persisted&&!loggedOut){activeModal=false;refresh()}});
start().catch(showError);
