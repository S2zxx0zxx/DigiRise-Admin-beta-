// Authenticated candidate workspace; never talks to legacy browser database paths.
const node=(tag,cls,value)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(value!==undefined)e.textContent=String(value);return e};
const money=x=>Number.isSafeInteger(x)?new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(x/100):'Unavailable';
const stages={new:['contacted','lost'],contacted:['qualified','lost'],qualified:['proposal','lost'],proposal:['won','lost'],won:['archived'],lost:['archived'],archived:[]};
const admin=[['overview','Founder Command Center','⌂'],['applications','Partner Applications','▤'],['partners','Partner Management','♙'],['deals','Deal Management','▦'],['clients','Client CRM','◉'],['payments','Payment Verification','₹'],['commission','Commission Management','◫'],['payouts','Payout Control Center','₹'],['rewards','Rewards & Referrals','☆'],['catalog','Services & Commission Policies','▧'],['reports','Analytics & Reports','▥'],['announcements','Announcements & Communication','◌'],['audit','Audit Logs','≡'],['health','System Health','◎'],['profile','Settings','⚙']];
const partner=[['overview','Overview','⌂'],['new','New Deal','+'],['deals','Pipeline','▦'],['history','History','≡'],['clients','Clients','◉'],['wallet','Wallet','₹'],['payouts','Payouts','◫'],['rewards','Rewards','☆'],['calculator','Calculator','▥'],['resources','Resources','▧'],['inbox','Inbox','◌'],['profile','Profile','⚙']];
const label=s=>s.replaceAll('_',' ').replace(/^./,x=>x.toUpperCase());
function decimal(x,scale=100){if(!/^\d+(\.\d{1,2})?$/.test(x))throw Error('Use a positive decimal with at most two places.');const [a,b='']=x.split('.');const n=BigInt(a)*BigInt(scale)+BigInt(b.padEnd(2,'0'));if(n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Amount too large.');return Number(n)}
// Founder-local preview; separately admitted synthetic handoff issues a one-time private link, never auto-submits.
export function renderPayuTestCheckout(role,checkout,quote,actions){
    if(role!=='founder'||!checkout||!(checkout.payuPreview===true||String(checkout.status).startsWith('payu_test_')))return null;
 const controls=node('section'),handoffButtons=[];
 controls.append(node('h4','','PayU sandbox checkout · revision '+quote.revision));
 const status=checkout.status;
 function lockControls(){for(const b of handoffButtons)b.disabled=true}
 function operation(caption,question,action,revoke=false){
  const button=node('button','',caption);button.type='button';handoffButtons.push(button);
  button.onclick=async()=>{
   if(button.disabled||!confirm(question))return;
   lockControls();
   try{
    const result=await action();
    if(revoke){if(result?.status!=='sandbox_handoff_revoked')throw Error('Invalid recovery result');if(controls.isConnected)controls.append(node('p','v3-status','Unused handoff access revoked. Same quote and attempt remain locked; reload authorized review for further options.'));return}
    const u=new URL(result.url);
    if(result.status!=='sandbox_handoff_created'||!Number.isSafeInteger(result.expiresInSeconds)||result.expiresInSeconds<=0||result.expiresInSeconds>900||u.protocol!=='https:'||u.origin!==location.origin||!u.hostname.endsWith('.digiriseindia.tech')||u.hostname==='www.digiriseindia.tech'||!/(?:^|[.-])(?:staging|test|sandbox)(?:[.-]|$)/.test(u.hostname)||u.pathname!=='/payu-test-handoff.html'||u.search||u.username||u.password||!/^#[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/.test(u.hash))throw Error('Invalid sandbox handoff');
    if(!controls.isConnected)return;
    const output=node('input');output.readOnly=true;output.value=u.href;output.setAttribute('aria-label','Private synthetic sandbox handoff link');controls.append(output,node('p','v3-status','Copy this short-lived one-time link for your own synthetic test only. Do not send to customers. No payment submitted; quote locked for review.'));
    output.select();
   }catch{controls.append(node('p','v3-status','Handoff could not be confirmed. Reload the authorized quote review; do not issue a replacement or retry a payment.'))}
   // A lost response may follow a committed operation: do not re-enable.
  };controls.append(button);
 }
 if(status==='payu_test_captured_review_required')controls.append(node('p','v3-status','Sandbox capture observed. Founder review required; no live payment, credit, or invoice confirmed.'));
 else if(status==='payu_test_conflict_review_required')controls.append(node('p','v3-status','Conflicting test checkout records. Review required; new checkout locked.'));
 else if(status==='payu_test_noncapture_review_required')controls.append(node('p','v3-status','PayU test noncapture status independently observed. No final reversal or safe retry proven. Checkout remains locked for Founder review.'));
 else if(status==='payu_test_review_required')controls.append(node('p','v3-status','Sandbox attempt pending or outcome uncertain. Failed or cancelled attempts remain locked until independently verified recovery.'));
 else if(status==='payu_test_handoff_unoffered'){
  controls.append(node('p','v3-status','No payment form has been offered. Founder may revoke or rotate access to this same unused sandbox attempt; quote remains locked.'));
  if(Number.isSafeInteger(checkout.payuHandoffGeneration)&&checkout.payuHandoffGeneration>=1){
   if(checkout.canReissueHandoff===true&&typeof actions?.reissue==='function')operation('Reissue same unused PayU sandbox handoff','Invalidate old grant/session and reissue access to the SAME unused sandbox transaction? No new order, quote or payment will be created.',actions.reissue);
   if(checkout.canRevokeHandoff===true&&typeof actions?.revoke==='function')operation('Revoke unused PayU sandbox handoff','Revoke this unused grant/session? The existing quote and sandbox attempt remain locked.',actions.revoke,true);
  }
 }else if(checkout.payuPreview===true&&status==='not_started'){
  controls.append(node('p','','Sandbox preview only. No order or transaction is created.'));
  const preview=node('button','','Review PayU sandbox preview');preview.type='button';preview.onclick=()=>{
   controls.querySelector('[data-payu-preview]')?.remove();const output=node('section');output.setAttribute('data-payu-preview','');output.setAttribute('role','status');
   output.append(node('p','','Approved test amount: '+money(quote.amountPaise)),node('p','','Synthetic identity only. No payment is submitted. Any hosted sandbox handoff requires its own explicit authorization; customer checkout remains unavailable.'));controls.append(output);
  };controls.append(preview);
  if(checkout.payuHandoff===true&&typeof actions?.issue==='function')operation('Prepare private PayU sandbox handoff','Reserve one synthetic sandbox attempt for this approved quote? No real payment or customer link will be created. The quote stays locked for independent review.',actions.issue);
 }else controls.append(node('p','v3-status','Sandbox checkout unavailable. Review required.'));
 return controls;

}
export async function mountWorkspace({auth,requestIdentity,exit,role,sessionActions}){
 const root=document.getElementById('secure-workspace');
 if(!auth?.currentUser||!root)return false;
 let overview,ending=false,disposeSession=()=>{},readEpoch=0;
 const pendingReads=new Map();
 async function endSession(reason){if(ending)return;ending=true;disposeSession();root.hidden=true;root.replaceChildren();document.getElementById('identity-shell').hidden=false;await exit(reason)}
 async function api(path,{view,cursor,partnerId,leadId,body}={}){
  if(!auth.currentUser)throw Error('Session expired');
  const q=new URLSearchParams();if(view)q.set('view',view);if(cursor)q.set('cursor',cursor);if(partnerId)q.set('partnerId',partnerId);if(leadId)q.set('leadId',leadId);
  // Role/assignment may have changed since the previous screen. Private
  // navigation always reauthorizes against server state; no data cache.
  const key=path+'?'+q.toString();
  const user=auth.currentUser,readKey=readEpoch+':'+user.uid+':'+key;
  if(!body&&pendingReads.has(readKey))return pendingReads.get(readKey);
  const invoke=async()=>{
  const token=await user.getIdToken();
  if(ending||auth.currentUser!==user)throw Error('Session ended');
  const r=await fetch('/api/'+key,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',credentials:'omit',redirect:'error'});
  const data=await r.json();if(!r.ok){if(sessionActions&&(r.status===401||['PARTNER_FORBIDDEN','AUTH_REQUIRED','ROLE_FORBIDDEN'].includes(data.error)))await endSession(r.status===401?'session-expired':'account-restricted');throw Object.assign(Error(data.error||'Service unavailable'),{status:r.status})}if(ending)throw Error('Session ended');
  return data;
  };
  if(body)return invoke();
  const pending=invoke();pendingReads.set(readKey,pending);
  try{return await pending}finally{if(pendingReads.get(readKey)===pending)pendingReads.delete(readKey)}
 }
 try{overview=await api('business',{view:'overview'});if(overview.role!==role)return false}catch{return false}
 const items=role==='founder'?admin:partner;
 root.replaceChildren();root.hidden=false;document.getElementById('identity-shell').hidden=true;
 const sidebar=node('nav','v3-sidebar');sidebar.setAttribute('aria-label','Workspace navigation');
 const brand=node('div','v3-brand',overview.preferences?.settings?.workspaceName||'DigiRise');brand.append(node('small','',role==='founder'?'Founder workspace':'Partner workspace'));sidebar.append(brand);
 const main=node('main','v3-main'),header=node('header','v3-header'),group=node('div','v3-header-group'),content=node('section','v3-content');
 const menu=node('button','v3-mobile-menu','☰');menu.setAttribute('aria-label','Open navigation');menu.onclick=()=>root.classList.toggle('v3-open');
 const current=node('strong','','Workspace'),right=node('div','v3-header-group'),theme=node('button','','Theme'),logout=node('button','','Sign out');
 theme.onclick=()=>{const html=document.documentElement;html.dataset.theme=html.dataset.theme==='dark'?'light':'dark';try{localStorage.setItem('digirise-theme',html.dataset.theme)}catch{}};
 logout.onclick=()=>endSession();
 group.append(menu,current);right.append(theme,logout);header.append(group,right);main.append(header,content);
 const backdrop=node('button','v3-backdrop');backdrop.setAttribute('aria-label','Close navigation');backdrop.onclick=()=>root.classList.remove('v3-open');
 root.append(backdrop,sidebar,main);let active='overview',seq=0;
 function applyPreferences(p){
  if(!p)return;
  const theme=p.profile?.theme||'system';document.documentElement.dataset.theme=theme==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):theme;
  root.dataset.density=p.profile?.density==='compact'?'compact':'comfortable';
  brand.firstChild.textContent=p.settings?.workspaceName||'DigiRise';
 }
 applyPreferences(overview.preferences);
 if(sessionActions){
  let last=Date.now(),started=last,idle=(overview.preferences?.settings?.idleMinutes||15)*60000;
  const stop=()=>{if(!root.hidden&&!ending)void endSession('session-expired').catch(()=>{})};
  const check=()=>{if(root.hidden||ending){disposeSession();return}if(Date.now()-last>=idle||Date.now()-started>=8*3600000)stop()};
  const activity=()=>{check();if(!ending)last=Date.now()};
  const events=['pointerdown','keydown','touchstart'];
  events.forEach(e=>document.addEventListener(e,activity,{passive:true}));document.addEventListener('visibilitychange',check);
  const timer=setInterval(check,15000);
  disposeSession=()=>{clearInterval(timer);events.forEach(e=>document.removeEventListener(e,activity));document.removeEventListener('visibilitychange',check)};
  sessionActions.setIdleLimit=minutes=>{idle=minutes*60000;check()};
 }
 const nav=new Map();
 for(const [key,title,icon] of items){const b=node('button','v3-nav');b.setAttribute('aria-label',title);b.append(node('span','v3-symbol',icon),node('span','v3-label',title));b.onclick=()=>navigate(key);sidebar.append(b);nav.set(key,b)}
 const collapse=node('button','v3-collapse','‹');collapse.setAttribute('aria-label','Toggle sidebar');collapse.onclick=()=>root.classList.toggle('v3-collapsed');sidebar.append(collapse);
 const dock=node('nav','v3-dock');dock.setAttribute('aria-label','Quick navigation');const dockButtons=new Map();
 for(const key of role==='founder'?['overview','applications','deals','payouts']:['overview','new','deals','wallet']){
  const item=items.find(i=>i[0]===key),b=node('button','v3-dock-button');b.append(node('span','v3-symbol',item[2]),node('span','',item[1].replace('Founder Command Center','Home').replace('Partner Applications','Applications').replace('Deal Management','Deals').replace('Payout Control Center','Payouts')));b.onclick=()=>navigate(key);dock.append(b);dockButtons.set(key,b);
 }
 const more=node('button','v3-dock-button');more.append(node('span','v3-symbol','☰'),node('span','','More'));more.onclick=()=>root.classList.toggle('v3-open');dock.append(more);root.append(dock);
 const heading=(title,desc)=>{content.append(node('h1','',title));if(desc)content.append(node('p','',desc))};
 const card=(title)=>{const box=node('section','v3-card');if(title)box.append(node('h2','',title));content.append(box);return box};
 const message=x=>content.append(node('div','v3-status',x));
 const stat=(rows)=>{const grid=node('div','v3-stats');for(const [k,v] of rows){const box=node('div','v3-stat');box.append(node('span','',k),node('strong','',v));grid.append(box)}content.append(grid)};
 function table(box,heads,rows){
  if(!rows.length){box.append(node('p','v3-empty','No records found.'));return}
  const scroll=node('div','v3-scroll'),t=node('table','v3-table'),thead=node('thead'),tr=node('tr');
  for(const h of heads)tr.append(node('th','',h));thead.append(tr);t.append(thead);
  const tbody=node('tbody');for(const row of rows){const tr=node('tr');for(const value of row){const td=node('td');if(value instanceof Node)td.append(value);else td.textContent=String(value??'—');tr.append(td)}tbody.append(tr)}t.append(tbody);scroll.append(t);box.append(scroll);
 }
 function action(title,fn){const b=node('button','',title);b.onclick=async()=>{b.disabled=true;try{await fn();await navigate(active)}catch(e){message(e.status===429?'Workspace busy. Retry the same unchanged action in a few seconds.':e.status===403?'Recent authorized sign-in required.':'Request failed. Retry the same unchanged action.')}finally{b.disabled=false}};return b}
 function field(form,title,type='text',options){
  const l=node('label','',title),input=node(options?'select':'input');if(options){for(const [value,name] of options){const o=node('option','',name);o.value=value;input.append(o)}}else input.type=type;
  input.required=true;l.append(input);form.append(l);return input;
 }
 function submit(form,caption,fn){
  const b=node('button','v3-primary',caption);b.type='submit';form.append(b);
  let operationId,previous;
  form.onsubmit=async e=>{e.preventDefault();if(b.disabled)return;b.disabled=true;
   try{const data=fn();const fingerprint=JSON.stringify(data);if(previous!==fingerprint){previous=fingerprint;operationId=crypto.randomUUID()}await api('business',{body:{...data,id:operationId}});await navigate(active)}
   catch(error){message(error.status===429?'Workspace busy. Retry in a few seconds.':error.message?.startsWith('Use a positive')?error.message:'Request not completed. Verify details and retry.')}
   finally{b.disabled=false}
  };
 }
 async function list(view){return api('business',{view})}
 function nextPage(box,data,view,render){
  if(!data.nextCursor)return;
  const next=node('button','','Next page');next.onclick=async()=>{next.disabled=true;try{const page=await api('business',{view,cursor:data.nextCursor});box.replaceChildren();render(box,page);nextPage(box,page,view,render)}catch{message('Unable to load next page.');next.disabled=false}};box.append(next)
 }
 const showList=(view,title,data,heads,rows)=>{const b=card(title);const render=(box,page)=>table(box,heads,page.items.map(rows));render(b,data);nextPage(b,data,view,render)};
 // Dedicated review within the existing Deal Management row. Never initiate
 // provider checkout from the quote approval UI.
 async function quoteReview(box,leadId){
  box.replaceChildren(node('p','','Loading authorized quote review…'));
  const notify=text=>box.append(node('p','v3-status',text));
  try{
   const context=await api('quote',{leadId});if(!box.isConnected)return;
   box.replaceChildren(node('h3','','Founder quote review'),node('p','','Staging only. Quote approval alone never creates an order or collects money. Checkout actions below require separate authorization.'));
   const history=node('section');table(history,['Revision','Status','Approved amount','Attribution'],context.quotes.map(q=>[q.revision,label(q.status),money(q.amountPaise),q.attribution==='partner'?q.partnerId:'Direct']));
   box.append(history);
   for(const q of context.quotes){
    if(!q.commercialSnapshot)continue;
    const details=node('details'),snapshot=q.commercialSnapshot;
    details.append(node('summary','','Approved review · revision '+q.revision),node('p','','Quote '+q.id+' · expires '+new Date(q.expiresAt).toLocaleString()),
     node('p','','Base '+money(snapshot.baseAmountPaise)+' · Tax '+money(snapshot.taxPaise)+' · Total '+money(q.amountPaise)+' · External costs excluded'),
     node('p','','Scope: '+snapshot.scopeText),node('p','','Terms: '+snapshot.termsText),node('p','','Contract version '+snapshot.contractVersion+' · Customer acceptance '+snapshot.acceptanceReference+' · Tax review '+snapshot.taxTreatmentReference));
    box.append(details);
    if(q.status==='approved')details.append(documentDraftControls(q,'proposal'),documentDraftControls(q,'tax_invoice_draft'));
    if(q.checkout?.paymentStatus==='verified')details.append(documentDraftControls(q,'receipt'));
    const checkout=q.checkout;if(!checkout)continue;
    const payuControls=renderPayuTestCheckout(role,checkout,q,{issue:()=>api('payu-handoff',{body:{action:'issue',quoteId:q.id,revision:q.revision}}),reissue:()=>api('payu-handoff',{body:{action:'reissue',quoteId:q.id,revision:q.revision,expectedGeneration:checkout.payuHandoffGeneration}}),revoke:()=>api('payu-handoff',{body:{action:'revoke',quoteId:q.id,revision:q.revision,expectedGeneration:checkout.payuHandoffGeneration}})});if(payuControls){box.append(payuControls);continue}
    const controls=node('section');
    controls.append(node('h4','','Test checkout · revision '+q.revision),node('p','','Order status: '+label(checkout.status)));
    const execute=(caption,fn)=>{const b=node('button','',caption);b.type='button';b.onclick=async()=>{if(b.disabled)return;b.disabled=true;try{await fn()}catch{notify('Checkout action not completed. Reload the authorized review before retrying.')}finally{b.disabled=false}};return b};
    if(checkout.canCreate)controls.append(execute('Create test provider order',async()=>{
     if(!confirm('Create one Razorpay TEST order for this approved quote? No real payment is collected.'))return;
     await api('checkout',{body:{quoteId:q.id,revision:q.revision}});await quoteReview(box,leadId);
    }));
    if(checkout.canRecover){
     const form=node('form','v3-form'),provider=field(form,'Existing test provider order ID'),recover=node('button','v3-primary','Reconcile existing order');recover.type='submit';form.append(recover);controls.append(node('p','','Order result uncertain. Do not create a second provider order.'),form);
     form.onsubmit=async e=>{e.preventDefault();if(recover.disabled)return;recover.disabled=true;try{await api('checkout',{body:{quoteId:q.id,revision:q.revision,providerOrderId:provider.value.trim()}});await quoteReview(box,leadId)}catch{notify('Order reconciliation unavailable. Verify the actual provider receipt and reference.')}finally{recover.disabled=false}};
    }
    if(checkout.orderId){
     controls.append(node('p','','Test order '+checkout.orderId+' · payment '+label(checkout.paymentStatus)));
     if(checkout.canIssueLink)controls.append(execute('Create one-time test payment link',async()=>{
      if(!confirm('Issue a new one-time TEST payment link for this verified customer? Previous links will be invalidated.'))return;
      const v=await api('guest-payment',{body:{action:'issue',orderId:checkout.orderId}});
      if(!controls.isConnected)return;
      const u=new URL(v.url);
      if(v.status!=='link_created_test'||u.protocol!=='https:'||u.origin===location.origin||u.pathname!=='/guest-payment.html'||!u.hash||u.search||u.username||u.password)throw Error('Invalid payment link');
      controls.querySelector('[data-payment-link]')?.remove();
      const output=node('input');output.readOnly=true;output.value=u.href;output.setAttribute('aria-label','One-time private test payment link');output.setAttribute('data-payment-link','');controls.append(output);output.select();
      controls.append(node('p','','Test only. Share privately with the verified customer before expiry ('+v.expiresInSeconds+' seconds).'));
     }));
     if(checkout.canRevokeLink)controls.append(execute('Revoke test payment link',async()=>{if(!confirm('Revoke access to this test payment order?'))return;await api('guest-payment',{body:{action:'revoke',orderId:checkout.orderId}});await quoteReview(box,leadId)}));
    }
    box.append(controls);
   }
   for(const q of context.quotes.filter(q=>q.canRevoke)){
    const form=node('form','v3-form'),reason=field(form,'Revoke revision '+q.revision+' reason'),confirmed=field(form,'Confirm revoke before checkout','checkbox');
    const b=node('button','','Revoke unstarted quote');b.type='submit';form.append(b);let prior,operationId;
    form.onsubmit=async e=>{e.preventDefault();if(b.disabled)return;b.disabled=true;
     try{if(prior!==reason.value){prior=reason.value;operationId=crypto.randomUUID()}await api('quote',{body:{action:'revoke',operationId,quoteId:q.id,revision:q.revision,reason:reason.value,cancellationConfirmed:confirmed.checked}});await quoteReview(box,leadId)}catch{notify('Revocation not completed. Verify no checkout exists and reauthorize.')}finally{b.disabled=false}
    };box.append(form);
   }
   if(!context.canApprove){notify('A live approval, inactive intake or checkout review prevents a new quote.');return}
   const catalog=context.catalog,form=node('form','v3-form'),kind=field(form,'Quote selection','select',[['plan','Managed plan'],['services','Individual services stack']]);
   const plan=field(form,'Managed plan','select',catalog.plans.map(x=>[x.id,x.name+' · '+money(x.standardMonthlyPaise)+'/month']));
   const serviceLabel=node('label','','Services (one of each reviewed scope)'),services=node('select');services.multiple=true;services.size=7;
   for(const x of catalog.services){const o=node('option','',x.name+' · '+money(x.startingPricePaise)+'/'+x.unit);o.value=x.id;services.append(o)}
   serviceLabel.append(services);form.append(serviceLabel);
   const months=field(form,'Billing term in months','select',catalog.tenures.map(x=>[String(x),String(x)]));
   const tax=field(form,'Verified tax amount in INR (enter 0 only if verified)'),previewButton=node('button','v3-primary','Review server price');previewButton.type='submit';form.append(previewButton);
   const previewBox=node('section');box.append(form,previewBox);
   const selection=()=>kind.value==='plan'?{kind:'plan',planId:plan.value,months:Number(months.value)}:{kind:'services',serviceIds:[...services.selectedOptions].map(o=>o.value),months:Number(months.value)};
   const reset=()=>{plan.parentElement.hidden=kind.value!=='plan';plan.disabled=kind.value!=='plan';serviceLabel.hidden=kind.value!=='services';services.disabled=kind.value!=='services';previewBox.replaceChildren()};
   kind.onchange=reset;for(const x of [plan,services,months,tax])x.addEventListener('change',()=>previewBox.replaceChildren());reset();
   form.onsubmit=async e=>{
    e.preventDefault();if(previewButton.disabled)return;previewButton.disabled=true;previewBox.replaceChildren();
    let request;
    try{
     request={action:'preview',leadId,catalogVersion:catalog.version,catalogSha256:catalog.sha256,selection:selection(),taxPaise:decimal(tax.value),externalCostsExcluded:true};
     const preview=await api('quote',{body:request});if(!previewBox.isConnected)return;
     previewBox.append(node('h4','','Server-computed review'),node('p','','Base '+money(preview.baseAmountPaise)+' · Discount '+money(preview.discountPaise)+' · Tax '+money(preview.taxPaise)+' · Total upfront '+money(preview.totalAmountPaise)),node('p','','External and third-party costs excluded. Individual starting prices require your explicit agreed scope before approval.'));
     const breakdown=node('details');breakdown.append(node('summary','','Selected line items'));table(breakdown,['Item','Unit price','Quantity','Subtotal'],preview.lines.map(x=>[x.name,money(x.unitPricePaise),x.quantity,money(x.lineAmountPaise)]));previewBox.append(breakdown);
     const approval=node('form','v3-form');
     function longField(title){const l=node('label','',title),v=node('textarea');v.required=true;v.maxLength=3000;v.rows=3;l.append(v);approval.append(l);return v}
     const scope=longField('Agreed scope and deliverables'),terms=longField('Agreed terms and full upfront billing'),contract=field(approval,'Approved contract version ID'),acceptance=field(approval,'Customer acceptance record ID'),taxRef=field(approval,'Verified tax treatment record ID'),expiry=field(approval,'Quote expiry in hours (1–168)','number'),milestones=longField('Approved milestones (one per line)');
     expiry.min='1';expiry.max='168';
     const attr=field(approval,'Attribution','select',[['','Choose explicit attribution'],...(preview.partnerId?[['partner','Assigned partner '+preview.partnerId]]:[['none','Direct customer (no commission)']])]);
     const policies=preview.compatibleCommissionPolicies||[];
     const policy=field(approval,'Approved commission policy','select',[['','Choose matching policy'],...policies.map(x=>[x.id,x.id+' · '+x.contractVersion+' · '+x.commissionBps/100+'% of verified captured total'])]);
     if(!preview.partnerId){policy.disabled=true;policy.required=false;policy.parentElement.hidden=true}
     if(preview.partnerId&&!policies.length){notify('No approved commission mapping for this partner and selection. Quote approval is blocked.');return}
     const reviewed=field(approval,'I reviewed the exact offer, scope, amount, terms and external cost exclusion','checkbox'),accepted=field(approval,'I verified the documented customer acceptance','checkbox'),taxConfirmed=field(approval,'I verified the legal tax treatment and referenced its record','checkbox');
     const save=node('button','v3-primary','Approve reviewed quote');save.type='submit';approval.append(save);previewBox.append(approval);
     let fingerprint,operationId;
     approval.onsubmit=async e=>{
      e.preventDefault();if(save.disabled)return;save.disabled=true;
      try{
       const command={...request,action:'approve',expectedSelectionDigest:preview.selectionDigest,expectedTotalPaise:preview.totalAmountPaise,expectedLeadVersion:preview.leadVersion,expectedAssignmentVersion:preview.assignmentVersion,expectedQuoteRevision:preview.quoteRevision,
        scopeText:scope.value,termsText:terms.value,contractVersion:contract.value.trim(),acceptanceReference:acceptance.value.trim(),taxTreatmentReference:taxRef.value.trim(),expiryHours:Number(expiry.value),milestoneLabels:milestones.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean),attribution:attr.value,commissionPolicyId:attr.value==='partner'?policy.value:null,approvalConfirmed:reviewed.checked,customerAcceptanceConfirmed:accepted.checked,taxTreatmentConfirmed:taxConfirmed.checked};
       const fp=JSON.stringify(command);if(fp!==fingerprint){fingerprint=fp;operationId=crypto.randomUUID()}
       await api('quote',{body:{...command,operationId}});await quoteReview(box,leadId);
      }catch(e){notify(e.message==='QUOTE_REVIEW_CHANGED'?'The intake or review changed; reload review and recompute the quote.':'Quote not approved. Verify authorization, reviewed terms and policy; no order was created.')}finally{save.disabled=false}
     };
    }catch{notify('Server price review unavailable; verify catalog selection and tax amount.')}finally{previewButton.disabled=false}
   };
  }catch{if(box.isConnected)notify('Quote review unavailable. Recent verified Founder sign-in and configured catalog are required.')}
 }
 function documentDraftControls(q,kind){
  const section=node('section'),button=node('button','',kind==='proposal'?'Generate proposal draft':kind==='tax_invoice_draft'?'Prepare reviewed GST invoice draft':'Generate test receipt draft'),result=node('section');
  button.type='button';section.append(button,result);
  button.onclick=async()=>{if(button.disabled)return;button.disabled=true;result.replaceChildren();
   const request={action:'previewDocumentDraft',quoteId:q.id,revision:q.revision,kind};
   try{
    const draft=await api('quote',{body:request});if(!section.isConnected)return;
    const pre=node('pre','',draft.content);pre.style.whiteSpace='pre-wrap';pre.style.overflowWrap='anywhere';
    const form=node('form','v3-form'),file=field(form,'Private blank Google Docs file ID'),ok=field(form,'I authorize writing this exact draft to the selected private blank document','checkbox'),save=node('button','v3-primary','Write private Google Docs draft');
    save.type='submit';form.append(save);result.append(pre,form);
    form.onsubmit=async e=>{e.preventDefault();if(save.disabled||!ok.checked)return;save.disabled=true;try{const v=await api('quote',{body:{...request,action:'writeDocumentDraft',fileId:file.value.trim(),expectedDigest:draft.digest,confirmed:true}});if(v.status!=='draft_written'||v.digest!==draft.digest)throw Error('Unverified');result.append(node('p','v3-status','Private draft written and read back. Not issued or shared.'))}catch{result.append(node('p','v3-status','Draft write not confirmed. Check private folder, credential and document content.'))}finally{save.disabled=false}};
   }catch{result.append(node('p','v3-status','Draft unavailable. Verify approved quote, required tax review or captured test payment.'))}finally{button.disabled=false}
  };return section;
 }
 // Existing payment workspace owns verified project onboarding and progress.
 function projectControls(box){
  const form=node('form','v3-form'),order=field(form,'Verified provider order reference'),load=node('button','v3-primary','Review customer project'),result=node('section');
  load.type='submit';form.append(load);box.append(form,result);
  let reviewSequence=0;
  async function review(orderId){
   const sequence=++reviewSequence;
   result.replaceChildren(node('p','','Loading authorized project…'));
   const call=body=>api('guest',{body});
   try{
    const p=await call({action:'review',orderId});if(!result.isConnected||sequence!==reviewSequence)return;
    result.replaceChildren(node('h3','','Project · '+p.orderReference),node('p','','Status: '+label(p.status)));
    const run=(name,body)=>{const b=node('button','',name);b.type='button';b.onclick=async()=>{b.disabled=true;try{await call(body);await review(orderId)}catch{result.append(node('p','v3-status','Action not completed. Reload review before retrying.'))}finally{b.disabled=false}};return b};
    if(p.status==='not_onboarded'){result.append(run('Create verified customer project',{action:'onboard',orderId}));return}
    const docs=node('section');docs.append(node('h4','','Customer documents'));
    table(docs,['Title','Type','Status','Action'],(p.documents||[]).map(d=>[d.title,label(d.kind),d.active?'Available':'Withdrawn',d.active?run('Withdraw document',{action:'withdrawDocument',orderId,expectedRevision:p.revision,documentId:d.id}):'Withdrawn']));
    result.append(docs);
    if(p.accessRevoked){result.append(node('p','','Guest access revoked. Progress changes require authorized review.'));return}
    if(['confirmed','in_progress','awaiting_customer'].includes(p.status)){
     const ownership=node('section','v3-project-section');ownership.append(node('h4','','Operational project assignment'),node('p','','Owner: '+(p.ownerAssigned?'Founder':'Review required')+' · Partner: '+(p.assignedPartnerId||'Unassigned')));
     const af=node('form','v3-form'),partnerId=field(af,'Active partner ID (blank to unassign)'),reason=field(af,'Reason for assignment'),consent=field(af,'I authorize this operational assignment','checkbox'),save=node('button','v3-primary','Save assignment');
     partnerId.required=false;partnerId.value=p.assignedPartnerId||'';reason.maxLength=240;save.type='submit';af.append(save);ownership.append(af,node('p','','Assignment is internal only. It does not alter commissions or grant customer document access.'));result.append(ownership);
     af.onsubmit=async e=>{e.preventDefault();if(save.disabled||!consent.checked)return;save.disabled=true;try{await call({action:'assignProject',orderId,expectedRevision:p.revision,partnerId:partnerId.value.trim()||null,reason:reason.value.trim(),confirmed:true});await review(orderId)}catch{ownership.append(node('p','v3-status','Assignment not completed. Review active partner and current revision.'))}finally{save.disabled=false}};
     const instructions=node('section','v3-project-section');instructions.append(node('h4','','Customer onboarding instructions'),node('p','','Publish project-specific instructions inside the existing secure guest portal. No email or message is sent automatically.'));
     const inf=node('form','v3-form'),messageLabel=node('label','','Approved customer instructions'),messageInput=node('textarea'),ok=field(inf,'I reviewed these instructions for this exact customer','checkbox'),publish=node('button','v3-primary','Publish customer instructions');
     messageInput.required=true;messageInput.maxLength=1000;messageInput.rows=4;messageInput.value=p.customerInstruction?.message||'';messageLabel.append(messageInput);inf.prepend(messageLabel);publish.type='submit';inf.append(publish);instructions.append(inf);
     inf.onsubmit=async e=>{e.preventDefault();if(publish.disabled||!ok.checked)return;publish.disabled=true;try{await call({action:'publishInstruction',orderId,expectedRevision:p.revision,message:messageInput.value.trim(),confirmed:true});await review(orderId)}catch{instructions.append(node('p','v3-status','Publication not confirmed. Use a short plain-text instruction and review the current revision.'))}finally{publish.disabled=false}};
     if(p.customerInstruction)instructions.append(run('Withdraw customer instructions',{action:'withdrawInstruction',orderId,expectedRevision:p.revision,confirmed:true}));
     result.append(instructions);
    }
    const df=node('form','v3-form'),file=field(df,'Private Drive PDF file ID'),dt=field(df,'Document title'),kind=field(df,'Document type','select',[['proposal','Proposal'],['invoice','Invoice'],['deliverable','Deliverable']]),check=node('button','v3-primary','Inspect private PDF'),preview=node('section');
    check.type='submit';df.append(check);docs.append(df,preview);
    for(const x of [file,dt,kind])x.addEventListener('input',()=>preview.replaceChildren());
    df.onsubmit=async e=>{
     e.preventDefault();if(check.disabled)return;check.disabled=true;preview.replaceChildren();
     const request={action:'reviewDocument',orderId,expectedRevision:p.revision,fileId:file.value.trim(),title:dt.value.trim(),kind:kind.value};
     try{
      const v=await call(request);if(!preview.isConnected||sequence!==reviewSequence||request.fileId!==file.value.trim()||request.title!==dt.value.trim()||request.kind!==kind.value)return;
      preview.append(node('p','','Private PDF inspected · '+v.byteLength+' bytes · SHA-256 '+v.sha256),node('p','','Open the original private file in your authorized Drive separately and verify the exact content, customer and permissions. This does not generate an invoice.'));
      const approval=node('form','v3-form'),confirmed=field(approval,'I reviewed the exact PDF, customer and permitted sharing','checkbox'),publish=node('button','v3-primary','Publish approved document');publish.type='submit';approval.append(publish);preview.append(approval);
      approval.onsubmit=async e=>{e.preventDefault();if(publish.disabled||!confirmed.checked)return;publish.disabled=true;try{await call({...request,action:'publishDocument',expectedSha256:v.sha256,confirmed:true});await review(orderId)}catch{preview.append(node('p','v3-status','Publication not completed. Re-inspect the current PDF and project before retrying.'))}finally{publish.disabled=false}};
     }catch{if(preview.isConnected)preview.append(node('p','v3-status','Private PDF inspection unavailable. Check Drive authorization and file permissions.'))}finally{check.disabled=false}
    };
    table(result,['Milestone','Status','Action'],p.milestones.map(m=>[m.label,label(m.status),m.status==='pending'?run('Start',{action:'milestone',orderId,expectedRevision:p.revision,milestoneId:m.id,status:'in_progress'}):m.status==='in_progress'?run('Complete',{action:'milestone',orderId,expectedRevision:p.revision,milestoneId:m.id,status:'completed'}):'Completed']));
    const transitions={confirmed:['in_progress'],in_progress:['awaiting_customer','delivered'],awaiting_customer:['in_progress','delivered'],delivered:['closed'],closed:[]};
    for(const status of transitions[p.status]||[]){if(status==='delivered'&&!p.milestones.every(m=>m.status==='completed'))continue;result.append(run('Set '+label(status),{action:'projectStatus',orderId,expectedRevision:p.revision,status}))}
    const issue=node('button','','Create one-time guest link');issue.type='button';
    issue.onclick=async()=>{issue.disabled=true;try{const v=await call({action:'issue',projectId:p.projectId});const output=node('input');output.readOnly=true;output.value=location.origin+v.path;output.setAttribute('aria-label','One-time private guest link');result.append(node('p','','Share privately with the verified customer. Link expires in 15 minutes.'),output);output.select()}catch{result.append(node('p','v3-status','Guest link unavailable.'))}finally{issue.disabled=false}};
    const revoke=node('button','','Revoke guest access');revoke.type='button';revoke.onclick=async()=>{if(!confirm('Revoke all guest access to this project?'))return;revoke.disabled=true;try{await call({action:'revoke',projectId:p.projectId});await review(orderId)}catch{result.append(node('p','v3-status','Revocation not confirmed.'))}finally{revoke.disabled=false}};
    result.append(issue,revoke);
   }catch{if(result.isConnected&&sequence===reviewSequence)result.replaceChildren(node('p','v3-status','Project review unavailable. Verify payment reference, recent Founder MFA and staging configuration.'))}
  }
  form.onsubmit=async e=>{e.preventDefault();if(load.disabled)return;load.disabled=true;try{await review(order.value.trim())}finally{load.disabled=false}};
 }
 async function navigate(key){
  active=key;readEpoch++;const version=++seq;root.classList.remove('v3-open');for(const [k,b] of [...nav,...dockButtons])b.setAttribute('aria-current',k===key?'page':'false');current.textContent=items.find(i=>i[0]===key)?.[1]||'Workspace';content.replaceChildren();
  const still=()=>version===seq&&!root.hidden&&!ending;
  try{
   const title=current.textContent;
   if(key==='overview'||key==='reports'){
    const d=version===1&&key==='overview'?overview:await api('business',{view:'overview'});if(!still())return;heading(title,'Current recorded activity. Deal stages do not represent collected revenue.');
    stat([['Total deals',d.dealCount],['Qualified',d.dealCounts.qualified],['Proposal',d.dealCounts.proposal],['Won deals',d.dealCounts.won]]);
    if(d.finance){
     stat([['Available commission',money(d.finance.available)],['Reserved',money(d.finance.reserved)],['Settled',money(d.finance.debits)]]);
     if(d.finance.reversed!==undefined)stat([['Reversed commission',money(d.finance.reversed)],['Paid-out recovery shortfall',money(d.finance.recoveryShortfall)],['Reservation shortfall',money(d.finance.reservationShortfall)]]);
     if(d.finance.reviewRequired)message('Payment reversal review pending. New financial actions are paused.');
    }
    const b=card('Pipeline');table(b,['Stage','Deals'],Object.entries(d.dealCounts).map(([k,v])=>[label(k),v]));
    if(role==='partner'&&d.planning){
     const goals=card('Monthly deal goals'),goalForm=node('form','v3-form'),month=field(goalForm,'Month (YYYY-MM)','month'),target=field(goalForm,'Target deals (1–50)','number');
     target.min='1';target.max='50';target.step='1';submit(goalForm,'Save monthly goal',()=>({type:'setMonthlyGoal',month:month.value,target:Number(target.value)}));goals.append(goalForm);
     table(goals,['Month','Target deals'],d.planning.goals.map(g=>[g.month,g.target]));
     const follow=card('Upcoming and overdue follow-ups');table(follow,['Deal','Due date','Reminder note'],d.planning.followups.map(x=>[x.name,x.dueDate,x.note||'']));
     follow.append(node('p','','Dates are India calendar dates. Update or clear reminders in Pipeline. No payment or automatic customer contact is triggered.'));
    }
    if(Number.isSafeInteger(d.intakeCount)&&d.intakeCounts){
     const incoming=card('Website inquiries');incoming.append(node('p','','Accepted canonical leads; not verified contracts or won deals.'));
     table(incoming,['Status','Inquiries'],Object.entries(d.intakeCounts).map(([k,v])=>[label(k),v]));
    }
   }else if(key==='applications'){
    const d=await requestIdentity('applications');if(!still())return;heading(title,'Approval requires separate verified account provisioning.');
    const b=card('Pending applications');table(b,['Name','Submitted','Action'],d.applications.map(a=>[a.name,new Date(a.submittedAt).toLocaleDateString(),(()=>{const controls=node('div');controls.append(action('Approve for provisioning',()=>requestIdentity('',{type:'review',uid:a.uid,decision:'approve'})),action('Reject',()=>requestIdentity('',{type:'review',uid:a.uid,decision:'reject'})));return controls})()]));
    const ready=card('Approved — awaiting provisioning');table(ready,['Name','Action'],(d.provisioning||[]).map(a=>[a.name,action('Provision verified account',()=>api('provision',{body:{uid:a.uid}}))]));
   }else if(key==='partners'){
    const d=await list('partners');if(!still())return;heading(title,'Server-verified partner membership.');showList('partners','Membership',d,['Partner ID','Access','Management'],p=>{
     const controls=node('div');
     if(p.canChangeAccess){
      const form=node('form','v3-form'),reason=field(form,'Access change reason'),confirmAccess=field(form,'I confirm this membership access change','checkbox');
      submit(form,p.active?'Suspend workspace access':'Restore workspace access',()=>{if(!confirmAccess.checked)throw Error('Confirmation required');return {type:'setPartnerAccess',partnerId:p.id,expectedRevision:p.accessRevision,active:!p.active,reason:reason.value}});
      controls.append(form);
     }else controls.append(node('span','','Provisioning or reconciliation required'));
     return [p.id,label(p.accessState|| (p.active?'active':'inactive')),controls];
    });
   }else if(key==='deals'||key==='history'){
    const d=await list('deals');if(!still())return;heading(title,'Server-side deal pipeline and recorded history.');
    const rows=x=>{
     const incoming=x.canonicalLead;
     const cells=[x.name,x.serviceName,incoming?'Website lead · '+label(incoming.status):label(x.stage),incoming?'No approved quote':money(x.quotedPricePaise)];
     if(role==='founder'){
      const controls=node('div');
      if(incoming){
       const details=node('details'),summary=node('summary','','Intake '+incoming.reference);
       details.append(summary,node('p','','Contact: '+x.contact),node('p','','Source status: '+label(incoming.status)+' · v'+incoming.version));
       const info=x.intakeDetails||{};
       for(const [key,labelText] of [['phone','Phone'],['company','Company'],['website','Website'],['wings','Business wings'],['budget','Budget'],['message','Requirements'],['planId','Plan'],['tenure','Months'],['serviceIds','Selected services']]){
        if(info[key]!==undefined)details.append(node('p','',labelText+': '+(Array.isArray(info[key])?info[key].join(', '):info[key])));
       }
       details.append(node('p','','Marketing opt-in: '+(info.marketingConsent===true?'Yes':'No')));
       const estimate=x.intakeEstimate;
       if(estimate)details.append(node('p','','Nonbinding estimate; taxes and external costs excluded. '+(estimate.planId?'Contract subtotal '+money(estimate.contractSubtotalMinor):'Monthly '+money(estimate.monthlySubtotalMinor)+' · Other '+money(estimate.otherSubtotalMinor))));
       controls.append(details,node('p','','Assigned partner: '+(x.partnerId||'Unassigned')));
       if(x.assignmentAllowed||x.assignmentRemovalAllowed){
        const form=node('form','v3-form'),partner=field(form,'Partner ID (blank removes access)'),reason=field(form,'Authorized assignment reason'),confirmed=field(form,'I confirm that access is authorized for this inquiry and partner','checkbox');
        partner.required=false;partner.value=x.assignmentAllowed?(x.partnerId||''):'';
        if(!x.assignmentAllowed)partner.disabled=true;
        submit(form,'Save authorized assignment',()=>({type:'assignCanonicalLead',dealId:x.id,partnerId:partner.value.trim()||null,expectedAssignmentVersion:x.assignmentVersion,authorizationConfirmed:confirmed.checked,reason:reason.value}));
        controls.append(form);
       }else controls.append(node('p','','Assignment unavailable: '+(x.assignmentLocked?'financial review required':'intake not assignable')));
       controls.append(node('p','','Canonical status is read-only; update its authoritative workflow, not this projection.'));
       if(incoming.id&&!['partner','feedback'].includes(incoming.kind)){
        const review=node('button','','Review quote'),reviewBox=node('section');
        review.onclick=()=>quoteReview(reviewBox,incoming.id);controls.append(review,reviewBox);
       }
      }else for(const stage of stages[x.stage]||[]){const operationId=crypto.randomUUID();controls.append(action(label(stage),()=>api('business',{body:{type:'stageDeal',id:operationId,dealId:x.id,stage}})))}
      cells.push(controls);
     }else{
      const controls=node('div');
      if(x.canSetFollowup){
       const form=node('form','v3-form'),due=field(form,'Follow-up date','date'),note=field(form,'Reminder note');
       due.required=true;note.required=false;note.maxLength=240;
       due.value=x.followup?.dueDate||'';note.value=x.followup?.note||'';
       submit(form,'Save follow-up',()=>({type:'setFollowup',dealId:x.id,dueDate:due.value,note:note.value}));
       controls.append(form);
       if(x.followup){const op=crypto.randomUUID();controls.append(action('Clear follow-up',()=>api('business',{body:{type:'setFollowup',id:op,dealId:x.id,dueDate:null,note:''}})))}
      }else controls.append(node('span','','No active follow-up'));
      cells.push(controls);
     }return cells;
    };showList('deals','Deals and website inquiries',d,['Client','Service','Stage / Lead status','Quoted price',role==='founder'?'Next action':'Follow-up'],rows);
   }else if(key==='new'){
    const d=await list('catalog');if(!still())return;heading(title,'Submit a lead with authorized contact details. No commission is credited until collection is verified.');
    const b=card('Deal details'),form=node('form','v3-form');
    if(!d.items.length){b.append(node('p','','No active services are configured.'));return}
    const name=field(form,'Client name'),contact=field(form,'Client email or phone'),service=field(form,'Service','select',d.items.map(x=>[x.id,x.name+' · '+money(x.pricePaise)])),consent=field(form,'I have permission to share these contact details','checkbox');
    submit(form,'Submit deal',()=>({type:'submitDeal',name:name.value,contact:contact.value,serviceId:service.value,consent:consent.checked}));b.append(form);
   }else if(key==='clients'){
    const d=await list('clients');if(!still())return;heading(title,'Clients derived from authorized deal records.');showList('clients','Clients',d,['Name','Contact','Deals'],x=>[x.name,x.contact,x.dealCount]);
   }else if(key==='catalog'||key==='calculator'){
    const d=await list('catalog');if(!still())return;heading(title,key==='calculator'?'Estimate based on current server catalog policy; not earned commission.':'Manage service pricing and commission policy.');
    showList('catalog','Services',d,['Service','Price','Rate'],x=>[x.name,money(x.pricePaise),x.commissionBps/100+'%']);
    const b=card(key==='calculator'?'Commission estimate':'Create or update service'),form=node('form','v3-form');
    if(key==='calculator'){
     if(!d.items.length){b.append(node('p','','No active services.'));return}
     const choice=field(form,'Service','select',d.items.map(x=>[x.id,x.name])),output=node('strong');
     const update=()=>{const x=d.items.find(s=>s.id===choice.value);output.textContent=money(Number((BigInt(x.pricePaise)*BigInt(x.commissionBps)+5000n)/10000n))};choice.onchange=update;form.append(output);update();b.append(form);
    }else{
     const serviceId=field(form,'Service ID'),name=field(form,'Name'),price=field(form,'Price in INR'),rate=field(form,'Commission percentage'),enabled=field(form,'Active','select',[['yes','Active'],['no','Inactive']]);
     submit(form,'Save service',()=>({type:'upsertService',serviceId:serviceId.value,name:name.value,pricePaise:decimal(price.value),commissionBps:decimal(rate.value),active:enabled.value==='yes'}));b.append(form);
     const rb=card('Partner resources'),rf=node('form','v3-form'),rid=field(rf,'Resource ID'),category=field(rf,'Category','select',[['sales','Sales materials'],['service','Service information'],['guidelines','Guidelines'],['onboarding','Onboarding']]),rt=field(rf,'Title'),rc=field(rf,'Content'),ra=field(rf,'Visibility','select',[['yes','Active'],['no','Inactive']]);
     submit(rf,'Save resource',()=>({type:'publishResource',resourceId:rid.value,category:category.value,title:rt.value,content:rc.value,active:ra.value==='yes'}));rb.append(rf);
    }
   }else if(key==='payments'){
    const d=await list('payments');if(!still())return;heading(title,'Only server-reconciled payment evidence is displayed.');showList('payments','Evidence',d,['Payment ID','Partner','Amount','Reconciled refunds','Status','Action'],x=>{
     const op=crypto.randomUUID();
     const control=x.attribution==='none'?'No partner attribution':x.status==='verified'&&typeof x.partnerId==='string'?action('Credit verified payment',()=>api('finance',{body:{type:'credit',id:op,partnerId:x.partnerId,evidenceId:x.id}})):x.status==='disputed'&&x.refundPolicyConfigured&&!x.chargebackReviewRequired?action('Reconcile verified refunds',()=>api('finance',{body:{type:'reconcileRefunds',id:op,partnerId:x.partnerId,evidenceId:x.id}})):'Review required / no verified credit';
     return [x.paymentId,x.attribution==='none'?'Direct customer':x.partnerId,money(x.amountPaise),money(x.refundReconciledPaise??0),label(x.status),control];
    });
    if(role==='founder')projectControls(card('Verified customer projects'));
   }else if(key==='payouts'||key==='wallet'||key==='commission'){
    const d=key==='payouts'?await list('payouts'):null;
    const f=role==='partner'?await api('finance',{partnerId:overview.partnerId}):null;
    if(!still())return;heading(title,'Verified ledger values, INR. Payout transfer requires independently verified beneficiary and bank evidence.');
    if(f){
     stat([['Credits',money(f.credits)],['Settled',money(f.debits)],['Reserved',money(f.reserved)],['Available',money(f.available)]]);
     if(f.reversed!==undefined)stat([['Reversed commission',money(f.reversed)],['Paid-out recovery shortfall',money(f.recoveryShortfall)],['Reservation shortfall',money(f.reservationShortfall)]]);
     if(f.reviewRequired)message('Payment reversal review pending. New financial actions are paused.');
    }
    if(d)showList('payouts','Payouts',d,['Partner','Payout','Amount','Status',...(role==='founder'?['Evidence review','Action']:[])],x=>{
     const row=[x.partnerId,x.payoutId,money(x.amountPaise),label(x.status)];
     if(role!=='founder')return row;
     const review=x.review||{},controls=node('div');
     if(review.canSettle&&review.evidenceId){
      const op=crypto.randomUUID();
      controls.append(action('Record verified settlement',async()=>{if(confirm('Record this independently verified bank settlement? This does not transfer money.'))await api('finance',{body:{type:'settle',id:op,partnerId:x.partnerId,payoutId:x.payoutId,evidenceId:review.evidenceId}})}));
     }
     if(review.canReject){
      const op=crypto.randomUUID();
      controls.append(action('Reject and release reservation',async()=>{if(confirm('Reject this unpaid request and release its reservation? Confirm no money has been transferred.'))await api('finance',{body:{type:'reject',id:op,partnerId:x.partnerId,payoutId:x.payoutId}})}));
     }
     if(!controls.childElementCount)controls.append(node('span','','No authorized action'));
     return [...row,review.reviewStatus?label(review.reviewStatus):'Unavailable',controls];
    });
    if(key==='payouts'&&role==='partner'){
     const destination=await api('business',{view:'destination'});if(!still())return;
     const b=card('Request payout');if(f?.reviewRequired||f?.recoveryShortfall>0||f?.reservationShortfall>0){b.append(node('p','','New payout requests are unavailable pending commission reconciliation.'));return}if(!destination.verified){b.append(node('p','','A verified payout destination is required. Contact authorized support for verification.'));return}
     b.append(node('p','','Verified destination: '+(destination.maskedLabel||'Confirmed')));const form=node('form','v3-form'),amount=field(form,'Amount in INR');const btn=node('button','v3-primary','Reserve payout');btn.type='submit';form.append(btn);b.append(form);let op,old;
     form.onsubmit=async event=>{event.preventDefault();if(btn.disabled)return;btn.disabled=true;try{const value=decimal(amount.value);if(old!==value){old=value;op=crypto.randomUUID()}await api('finance',{body:{type:'reserve',id:op,partnerId:overview.partnerId,payoutId:op,amount:value}});await navigate(active)}catch{message('Reservation not completed. Verify available balance and retry.')}finally{btn.disabled=false}};
    }

    if(key==='commission'&&role==='founder'){
     const partners=await list('partners');if(!still())return;
     const b=card('Partner ledger'),form=node('form','v3-form');if(!partners.items.length){b.append(node('p','','No partner ledgers configured.'));return}
     const pick=field(form,'Partner','select',partners.items.map(x=>[x.id,x.id])),output=node('p');const btn=node('button','v3-primary','Load ledger');btn.type='submit';form.append(btn,output);b.append(form);form.onsubmit=async e=>{e.preventDefault();btn.disabled=true;try{const v=await api('finance',{partnerId:pick.value});output.textContent='Credits: '+money(v.credits)+' · Available: '+money(v.available)+ ' · Reserved: '+money(v.reserved)+(v.reversed!==undefined?' · Reversed commission: '+money(v.reversed)+' · Paid-out recovery shortfall: '+money(v.recoveryShortfall)+' · Reservation shortfall: '+money(v.reservationShortfall):'')+(v.reviewRequired?' · Review required':'')}catch{output.textContent='Ledger unavailable.'}finally{btn.disabled=false}};
    }
   }else if(key==='announcements'||key==='inbox'){
    const d=await list(key==='inbox'?'inbox':'announcements');if(!still())return;heading(title,'Private workspace communication.');
    if(key==='announcements'){
     showList('announcements','Announcements',d,['Title','Message'],x=>[x.title,x.message]);const b=card('New announcement'),form=node('form','v3-form'),t=field(form,'Title'),m=field(form,'Message');submit(form,'Publish announcement',()=>({type:'announce',title:t.value,message:m.value}));b.append(form);
    }else {
     showList('inbox','Notifications',d,['Deal','Stage','Status'],x=>{const op=crypto.randomUUID();return [x.dealId,label(x.stage),x.read?'Read':action('Mark read',()=>api('business',{body:{type:'readNotification',id:op,notificationId:x.id}}))]});
     const notices=await list('announcements');if(still())showList('announcements','Announcements',notices,['Title','Message'],x=>[x.title,x.message]);
    }
   }else if(key==='rewards'){
    const d=await api('business',{view:'rewards'});if(!still())return;heading(title,'Only verified collection milestones and approved bonus ledger entries are counted.');
    const b=card('Verified progression');table(b,['Partner','Verified deals','Tier','Referrals','Approved bonus'],d.partners.map(x=>[x.partnerId,x.verifiedDeals,x.tier||'Not configured',x.referrals,money(x.approvedBonusPaise)]));
    if(d.policyConfigured){const t=card('Tier policy');table(t,['Tier','Verified deals','Bonus'],d.tiers.map(x=>[x.name,x.minDeals,money(x.bonusPaise)]))}else message('Reward policy is not configured; no bonus is inferred.');
    if(role==='founder'){
     const b=card('Verified referral attribution'),form=node('form','v3-form'),referrer=field(form,'Referrer partner ID'),invitee=field(form,'Invitee partner ID'),evidence=field(form,'Verified evidence ID');
     submit(form,'Record verified referral',()=>({type:'attributeReferral',referrerId:referrer.value,inviteeId:invitee.value,evidenceId:evidence.value}));b.append(form);
    }
   }else if(key==='resources'){
    const d=await list('resources');if(!still())return;heading(title,'Founder-published sales materials, service information and onboarding guidelines.');showList('resources','Materials',d,['Category','Title','Material'],x=>[label(x.category),x.title,x.content]);
   }else if(key==='audit'){
    const d=await list('audit');if(!still())return;heading(title,'Recorded successful business operations.');showList('audit','Audit events',d,['Action','Role','Target','Time'],x=>[label(x.action),x.role,x.target,new Date(x.createdAt).toLocaleString()]);
   }else if(key==='health'){
    await api('business',{view:'overview'});if(!still())return;heading(title,'Current authenticated API connectivity, not historical uptime.');stat([['Business API','Reachable']]);message('Full infrastructure observability is not connected.');
   }else if(key==='profile'){
    const d=await api('business',{view:'profile'});if(!still())return;applyPreferences(d);
    heading(title,'Manage your private workspace preferences and account security.');
    const b=card('Account identity');table(b,['Field','Value'],[['Verified email',auth.currentUser.email||'Verified account'],['Role',label(role)],['Partner ID',overview.partnerId||'Founder'],['Session storage','In memory']]);
    const prefs=card('Profile and appearance'),pf=node('form','v3-form'),name=field(pf,'Display name'),themePref=field(pf,'Theme preference','select',[['system','System'],['light','Light'],['dark','Dark']]),density=field(pf,'Table density','select',[['comfortable','Comfortable'],['compact','Compact']]);
    name.value=d.profile.displayName||'';name.maxLength=80;themePref.value=d.profile.theme;density.value=d.profile.density;
    submit(pf,'Save profile',()=>({type:'setWorkspaceProfile',expectedRevision:d.profile.revision,displayName:name.value,theme:themePref.value,density:density.value}));prefs.append(pf);
    if(role==='founder'){
     const settings=card('Workspace settings'),sf=node('form','v3-form'),workspace=field(sf,'Internal workspace name'),support=field(sf,'Authorized internal support email','email'),idle=field(sf,'Idle timeout (minutes)','number');
     workspace.value=d.settings.workspaceName;workspace.maxLength=60;support.required=false;support.value=d.settings.supportEmail;idle.min='5';idle.max='30';idle.step='1';idle.value=d.settings.idleMinutes;
     submit(sf,'Save workspace settings',()=>({type:'setFounderSettings',expectedRevision:d.settings.revision,workspaceName:workspace.value,supportEmail:support.value,idleMinutes:Number(idle.value)}));settings.append(sf,node('p','','Internal display and browser idle timeout only. Does not change public branding, payment policies, legal identity or provider credentials.'));
    }
    sessionActions?.setIdleLimit?.(d.settings.idleMinutes);
    const security=card('Account security');security.append(node('p','','Verified identity is managed by Firebase. Founder writes require recent MFA; sign in again when prompted.'));
    if(sessionActions){
     security.append(action('Send password reset email',async()=>{if(confirm('Request a reset email to your verified address?')){await sessionActions.resetPassword();alert('Password reset request submitted. Check your verified inbox.')}}));
     const revoke=node('button','','Sign out all sessions');revoke.type='button';revoke.onclick=async()=>{if(!confirm('Revoke all sessions for your own account, including this one? Recent sign-in is required.'))return;revoke.disabled=true;try{const r=await requestIdentity('',{type:'revokeSelfSessions'});if(r.status!=='sessions_revoked')throw Error('Unverified');await endSession('session-expired')}catch{message('Session revocation not confirmed. Sign in again before retrying.')}finally{revoke.disabled=false}};security.append(revoke);
    }
    security.append(node('p','','Lost authenticator access requires verified recovery through authorized support. No MFA bypass.'));
    if(d.settings.supportEmail)security.append(node('p','','Internal support: '+d.settings.supportEmail));
    // Optional private request intake; not an account erasure operation.
    let deletion;try{deletion=await requestIdentity('account-deletion')}catch{}
    if(!still())return;
    if(deletion&&Object.hasOwn(deletion,'request')){
     const privacy=card('Account and data deletion');
     privacy.append(node('p','','Submitting a request starts authorized review. It does not erase data, revoke access or alter financial records.'));
     if(deletion.request)privacy.append(node('p','v3-status',deletion.request.status==='under_review'?'Deletion request under review. No erasure confirmed.':'Deletion request received. No erasure confirmed.'));
     else{
      const requestButton=node('button','','Request account and data deletion');requestButton.type='button';
      requestButton.onclick=async()=>{
       if(!still())return;
       if(!confirm('Submit a request for your own account and data deletion? Nothing is erased now. Recent sign-in is required.'))return;
       requestButton.disabled=true;
       try{const r=await requestIdentity('',{type:'requestAccountDeletion'});if(!['requested','under_review'].includes(r?.request?.status))throw Error('Unverified');if(still()){requestButton.remove();privacy.append(node('p','v3-status','Deletion request recorded. No erasure confirmed.'))}}
       catch{if(still())message('Request not confirmed. Sign in again before retrying.')}
       finally{requestButton.disabled=false}
      };
      privacy.append(requestButton);
     }
     if(role==='founder'){
      let queue;try{queue=await requestIdentity('account-deletion-review')}catch{}
      if(!still())return;
      if(queue&&Array.isArray(queue.requests)){
       const review=card('Pending deletion request review');
       review.append(node('p','','Acknowledgement only; does not remove an account, data, or records.'));
       table(review,['Account reference','Requested','Action'],queue.requests.map(r=>[r.uid,new Date(r.requestedAt).toLocaleString(),action('Acknowledge for review',async()=>{if(confirm('Acknowledge the request for review only? No data is erased.')){await requestIdentity('',{type:'acknowledgeDeletionRequest',uid:r.uid})}})]));
       if(queue.remaining)review.append(node('p','','Additional pending requests: '+queue.remaining));
      }else privacy.append(node('p','','Sign in again with MFA to view pending requests.'));
     }
    }

   }
  }catch(e){if(still()){heading(current.textContent);message(e.status===429?'Workspace busy. Select this section again in a few seconds.':e.status===401?'Session expired. Sign out and sign in again.':'This data service is not available. No placeholder values are displayed.')}}
 }
 await navigate('overview');return true;
}
