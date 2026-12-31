// Minimal login-free project surface; no analytics, cache storage, local storage,
// arbitrary HTML, URLs from provider data or payment-success assumptions.
const byId=id=>document.getElementById(id);
const status=byId('guest-status'),details=byId('project-details');
const pretty={confirmed:'Confirmed',in_progress:'In progress',awaiting_customer:'Awaiting your response',delivered:'Delivered',closed:'Closed',pending:'Pending',completed:'Completed'};
const api='/api/guest';
function clearProject(){
 details.hidden=true;byId('order-reference').textContent='';byId('project-state').textContent='';
 byId('milestones').replaceChildren();byId('documents').replaceChildren();byId('customer-instructions').hidden=true;byId('customer-instruction-text').textContent='';
}
function list(container,entries,make,empty){
 container.replaceChildren();
 if(entries.length===0){const li=document.createElement('li');li.textContent=empty;container.append(li);return}
 for(const entry of entries){const li=document.createElement('li');make(li,entry);container.append(li)}
}
function project(value){
 clearProject();
 if(!value||typeof value.orderReference!=='string'||!Object.hasOwn(pretty,value.status)||!Array.isArray(value.milestones)||!Array.isArray(value.documents))throw new Error('invalid');
 byId('order-reference').textContent=value.orderReference;byId('project-state').textContent=pretty[value.status];
 list(byId('milestones'),value.milestones,(li,m)=>{li.textContent=m.label+' — '+(pretty[m.status]||'Status unavailable')},'No approved milestones to show yet.');
 list(byId('documents'),value.documents,(li,d)=>{
  if(typeof d.id!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(d.id)||typeof d.title!=='string')return;
  const a=document.createElement('a');a.textContent=d.title;a.href=api+'?action=document&documentId='+encodeURIComponent(d.id);a.download='DigiRise-document.pdf';a.referrerPolicy='no-referrer';li.append(a);
 },'No approved documents are available yet.');
 if(typeof value.instruction?.message==='string'&&value.instruction.message.length<=1000){byId('customer-instruction-text').textContent=value.instruction.message;byId('customer-instructions').hidden=false}
 status.textContent='Secure project access confirmed.';details.hidden=false;
}
async function request(url,value){
 const response=await fetch(url,{method:value?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
  ...(value?{headers:{'Content-Type':'application/json'},body:JSON.stringify(value)}:{})});
 if(!response.ok){const error=new Error('request');error.status=response.status;throw error}
 return response.json();
}
async function refresh(){
 let raw=location.hash.slice(1);
 if(location.hash||location.search){
  try{history.replaceState(null,'',location.pathname)}catch{raw='';throw new Error('history')}
 }
 if(raw){
  if(!/^[A-Za-z0-9_-]{43}$/.test(raw))throw new Error('invalid');
  const access=await request(api,{action:'exchange',token:raw});raw='';
  if(access?.status!=='authorized')throw new Error('invalid');
 }
 project(await request(api+'?action=status'));
}
function failure(error){
 clearProject();status.textContent=error?.status===503?'Secure project access is temporarily unavailable. Please retry later.':error?.status===429?'Too many attempts. Please wait and try again.':'This access link is invalid, expired or revoked. Ask your DigiRise representative for secure access.';
}
byId('guest-signout').addEventListener('click',async()=>{
 clearProject();status.textContent='Signing out…';
 try{await request(api,{action:'logout'});status.textContent='Signed out. Request a new secure access link if needed.'}
 catch{status.textContent='Unable to confirm sign-out. Close this tab and retry when online.'}
});
refresh().catch(failure);
// Do not restore previously rendered private state after history navigation.
window.addEventListener('pagehide',clearProject);
window.addEventListener('pageshow',event=>{if(event.persisted)refresh().catch(failure)});
