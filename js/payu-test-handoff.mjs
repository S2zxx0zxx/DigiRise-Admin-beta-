// Standalone synthetic sandbox page, not the authenticated workspace. Strict
// server form allowlist; never automatically submit; no live checkout support.
const allowedTxn=/^drp_[a-f0-9]{20}$/;
const token=/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/;
const keys=['key','txnid','amount','productinfo','firstname','email','phone','udf1','udf2','udf3','udf4','udf5','surl','furl','hash'];
const statuses={
 sandbox_ready:'One synthetic sandbox form may be prepared. It is not a payment.',
 review_required:'Sandbox form already offered or quote unavailable. Do not prepare another payment. Founder review required.',
 noncapture_review_required:'An independently verified noncapture observation is recorded. No safe retry or final reversal is established.',
 captured_review_required:'Sandbox capture observed. Founder review required; no live payment or ledger credit confirmed.'
};
export function validSandboxOrigin(value){
 try{const u=new URL(value);return u.protocol==='https:'&&u.origin===value&&!u.port&&!u.username&&!u.password&&u.hostname.endsWith('.digiriseindia.tech')&&u.hostname!=='www.digiriseindia.tech'&&/(?:^|[.-])(?:staging|test|sandbox)(?:[.-]|$)/.test(u.hostname)}catch{return false}
}
function exact(o,list){return o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===list.length&&list.every(k=>Object.hasOwn(o,k))}
function amountString(p){return String(BigInt(p)/100n)+'.'+String(BigInt(p)%100n).padStart(2,'0')}
export function validSandboxView(v){return exact(v,['testMode','transactionReference','amountPaise','currency','status'])&&v.testMode===true&&allowedTxn.test(v.transactionReference||'')&&v.currency==='INR'&&Number.isSafeInteger(v.amountPaise)&&v.amountPaise>=100&&Object.hasOwn(statuses,v.status)}
export function validSandboxForm(v,prior,origin){
 if(!validSandboxOrigin(origin)||!validSandboxView(prior)||prior.status!=='sandbox_ready'||!exact(v,['testMode','transactionReference','amountPaise','currency','status','expiresInSeconds','form'])||v.testMode!==true||v.status!=='sandbox_form_ready'||v.transactionReference!==prior.transactionReference||v.amountPaise!==prior.amountPaise||v.currency!=='INR'||!Number.isSafeInteger(v.expiresInSeconds)||v.expiresInSeconds<1||v.expiresInSeconds>180||!exact(v.form,['action','method','fields'])||v.form.action!=='https://test.payu.in/_payment'||v.form.method!=='POST')return false;
 const f=v.form.fields;
 return exact(f,keys)&&keys.every(k=>typeof f[k]==='string'&&f[k].length<=256&&!/[|\u0000-\u001f\u007f]/.test(f[k]))&&f.key.length>0&&f.txnid===v.transactionReference&&f.amount===amountString(v.amountPaise)&&f.productinfo==='DigiRise sandbox quote'&&f.firstname==='Sandbox'&&f.email==='sandbox@example.invalid'&&f.phone==='9999999999'&&f.udf1==='digirise-test'&&['udf2','udf3','udf4','udf5'].every(k=>f[k]==='')&&f.surl===origin+'/api/payu-return'&&f.furl===f.surl&&/^[a-f0-9]{128}$/.test(f.hash);
}
export function sandboxForm(document,v,prior,origin,now=Date.now){
 if(!validSandboxForm(v,prior,origin))throw Error('Invalid sandbox form');
 const form=document.createElement('form');form.method='POST';form.action=v.form.action;
 form.autocomplete='off';
 for(const k of keys){const input=document.createElement('input');input.type='hidden';input.name=k;input.value=v.form.fields[k];form.append(input)}
 const button=document.createElement('button');button.type='submit';button.textContent='Open PayU test checkout';form.append(button);
 const deadline=now()+v.expiresInSeconds*1000;let submitted=false;form.addEventListener('submit',e=>{if(submitted||now()>=deadline||form.action!=='https://test.payu.in/_payment'){e.preventDefault();button.disabled=true;button.textContent='Sandbox form expired or unavailable';return}submitted=true;button.disabled=true});
 return form;
}
export function mountSandboxHandoff({document,location,history,fetcher=fetch}){
 const $=id=>document.getElementById(id);
 const status=$('payu-status'),summary=$('payu-summary'),container=$('payu-form'),prepare=$('payu-prepare'),refresh=$('payu-refresh'),logout=$('payu-logout');
 let busy=false,closed=false,authoritative=null;
 const stopped=()=>closed||busy;
 function clear(){summary.hidden=true;prepare.hidden=true;container.replaceChildren();$('payu-reference').textContent='';$('payu-amount').textContent='';authoritative=null}
 function disable(){prepare.disabled=busy||closed;refresh.disabled=busy||closed;logout.disabled=busy||closed}
 async function request(body){
  const r=await fetcher('/api/payu-handoff',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!r.ok)throw Error('Handoff unavailable');return r.json();
 }
 function render(v){if(!validSandboxView(v))throw Error('Invalid status');authoritative=v;summary.hidden=false;prepare.hidden=v.status!=='sandbox_ready';$('payu-reference').textContent=v.transactionReference;$('payu-amount').textContent=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(v.amountPaise/100);status.textContent=statuses[v.status];disable()}
 async function read(){container.replaceChildren();render(await request({action:'status'}))}
 function fail(){clear();status.textContent='Private sandbox access is unavailable, expired or needs review. Ask the Founder; do not retry a payment.'}
 refresh.addEventListener('click',async()=>{if(stopped())return;busy=true;disable();try{await read()}catch{fail()}finally{busy=false;disable()}});
 prepare.addEventListener('click',async()=>{
  if(stopped()||authoritative?.status!=='sandbox_ready')return;
  busy=true;disable();const prior=authoritative;prepare.hidden=true;
  try{const response=await request({action:'prepare'});const form=sandboxForm(document,response,prior,location.origin);authoritative={...prior,status:'review_required'};container.replaceChildren(form);status.textContent='Sandbox form ready. Only click Open PayU test checkout for synthetic testing. No real payment is submitted automatically.'}
  catch{try{await read()}catch{fail()}}
  finally{busy=false;disable()}
 });
 logout.addEventListener('click',async()=>{if(stopped())return;closed=true;clear();disable();try{await request({action:'logout'});status.textContent='Signed out of private sandbox.'}catch{status.textContent='Unable to confirm sign-out. Close this tab and ask the Founder.'}});
 async function start(){
  let raw=location.hash.slice(1);if(location.hash||location.search){try{history.replaceState(null,'',location.pathname)}catch{raw='';throw Error('Unable to clear handoff')}}
  if(!validSandboxOrigin(location.origin))throw Error('Not staging');
  if(raw){if(!token.test(raw))throw Error('Invalid grant');const r=await request({action:'exchange',token:raw});raw='';if(r?.status!=='authorized')throw Error('Invalid session')}
  await read();
 }
 return start().catch(fail);
}
if(typeof document!=='undefined'&&document.getElementById('payu-status')){
 if(window.top!==window.self)document.getElementById('payu-status').textContent='Private sandbox is unavailable inside a frame.';
 else mountSandboxHandoff({document,location,history});
}
