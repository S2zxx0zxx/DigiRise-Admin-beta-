// Identity candidate is intentionally disabled until the server returns verified staging configuration.
import {mountWorkspace} from './secure-workspace.mjs';
import {startIdentityPwa} from './identity-pwa.mjs';
const el=id=>document.getElementById(id);
const form=el('identity-form'),status=el('status'),actions=el('actions');
let auth, sdk, screen, mode='partner', resolver, secret, busy=false, resetCode;
const screens={
 'partner-signup':['Partner signup','Create a verified account to apply for a partnership.',['email','password'],'Create account'],
 'verify-email':['Verify email','Open the verification message sent to your email before continuing.',[],''],
 'application-status':['Application status','Your application and approval status are private.',[],''],
 'partner-login':['Partner login','Sign in with your verified account.',['email','password'],'Sign in'],
 'admin-login':['Founder login','Founder access requires a verified account and multi-factor authentication.',['email','password'],'Sign in'],
 'mfa-setup':['Multi-factor setup','Secure your account using a time-based authenticator app.',['otp'],'Verify code'],
 'forgot-password':['Forgot password','Enter your email to request a password reset.',['email'],'Send reset email'],
 'reset-password':['Reset password','Choose a new password for your account.',['password'],'Reset password'],
 'account-recovery':['Account recovery','Use your verified email to recover access. For lost MFA, contact DigiRise through the approved support channel.',[],''],
 'session-expired':['Session expired','Sign in again to continue securely.',[],''],
 'account-restricted':['Account restricted','Your account cannot continue. Contact authorized support if this is unexpected.',[],''],
 'access-denied':['Access denied','Your identity does not have access to this workspace.',[],''],
 'apply':['Partner application','Submit your name for founder review.',['name'],'Submit application'],
 'mfa-challenge':['Verify second factor','Enter your six-digit authenticator code.',['otp'],'Verify and sign in'],
 'founder-applications':['Partner applications','Review pending applications. Approval is pending secure provisioning; this page does not grant roles.',[],''],
 'disabled':['Account access unavailable','The secure account service has not been enabled. No credentials will be collected.',[],'']
};
function message(text=''){status.textContent=text}
function button(label,handler){const b=document.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',()=>run(handler));actions.append(b)}
function render(next){
 screen=next;const [title,description,fields,cta]=screens[next];
 el('screen-title').textContent=title;el('screen-description').textContent=description;message();
 form.hidden=!fields.length;el('primary').textContent=cta;actions.replaceChildren();
 el('applications').hidden=true;el('applications').replaceChildren();el('mfa-secret').hidden=next!=='mfa-setup';
 if(next!=='mfa-setup'){el('setup-key').textContent='';secret=undefined}
 for(const [field,input] of [['name','full-name'],['email','email'],['password','password'],['otp','otp']]){
  const show=fields.includes(field);el(field+'-row').hidden=!show;el(input).required=show;el(input).disabled=!show;
  el(input).value='';
 }
 el('password').autocomplete=next==='partner-signup'||next==='reset-password'?'new-password':'current-password';
 el('password').minLength=next==='partner-signup'||next==='reset-password'?15:1;
 if(['partner-login','admin-login'].includes(next)){
  button('Forgot password',()=>render('forgot-password'));button('Account recovery',()=>render('account-recovery'));
  button(next==='admin-login'?'Partner login':'Founder login',()=>loginScreen(next==='admin-login'?'partner':'founder'));
  if(next==='partner-login')button('Create partner account',()=>render('partner-signup'));
 }else if(next==='verify-email'){
  button('Check verification',afterLogin);button('Resend verification email',async()=>{await sdk.sendEmailVerification(auth.currentUser);message('If delivery is available, a new verification email has been requested.')});
 }else if(['account-recovery','session-expired','account-restricted','access-denied','forgot-password','partner-signup','reset-password'].includes(next)){
  button('Back to sign in',()=>loginScreen(mode));
  if(next==='account-recovery')button('Reset password',()=>render('forgot-password'));
 }
 if(auth?.currentUser&&next!=='disabled')button('Sign out',async()=>{await sdk.signOut(auth);loginScreen(mode)});
}
function loginScreen(role='partner'){mode=role;resolver=undefined;render(role==='founder'?'admin-login':'partner-login')}
async function request(view='',body){
 const token=await auth.currentUser.getIdToken();
 const r=await fetch('/api/identity'+(view?'?view='+encodeURIComponent(view):''),{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',credentials:'omit',redirect:'error'});
 const value=await r.json();if(!r.ok)throw Object.assign(Error('Request failed'),{code:value.error,status:r.status});return value;
}
function workspaceSessionActions(){
 return {resetPassword:async()=>{const u=auth.currentUser;if(!u?.emailVerified||!u.email)throw Error('Verified email required');await sdk.sendPasswordResetEmail(auth,u.email)}};
}
async function leaveWorkspace(role,reason){
 try{await sdk.signOut(auth)}finally{loginScreen(role);if(reason==='session-expired'||reason==='account-restricted')render(reason)}
}
async function afterLogin(){
 const user=auth.currentUser;if(!user){render('session-expired');return}
 await sdk.reload(user);
 if(!user.emailVerified){render('verify-email');return}
 const token=await user.getIdTokenResult(true);
 if(mode==='founder'&&token.claims.role==='founder'&&!token.claims.firebase?.sign_in_second_factor){
  render('mfa-setup');const session=await sdk.multiFactor(user).getSession();
  secret=await sdk.TotpMultiFactorGenerator.generateSecret(session);el('setup-key').textContent=secret.secretKey;return;
 }
 const value=await request();
 if(mode==='founder'){
  if(value.role!=='founder'){await sdk.signOut(auth);render('access-denied');return}
  if(await mountWorkspace({auth,requestIdentity:request,role:'founder',sessionActions:workspaceSessionActions(),exit:reason=>leaveWorkspace('founder',reason)}))return;
  render('founder-applications');await refreshQueue();await showSelfDeletion();return;
 }
 if(value.role==='founder'){await sdk.signOut(auth);render('access-denied');return}
 if(value.role==='partner'&&await mountWorkspace({auth,requestIdentity:request,role:'partner',sessionActions:workspaceSessionActions(),exit:reason=>leaveWorkspace('partner',reason)}))return;
 if(!value.application&&value.role==='applicant'){render('apply');await showSelfDeletion();return}
 render('application-status');
 const a=value.application;
 if(a)message(({pending:'Application pending founder review.',approved_pending_provisioning:'Approved. Secure workspace provisioning is pending.',rejected:'Application was not approved.',provisioned:'Verified account provisioned. Sign in again to access the workspace.'})[a.status]||'Contact authorized support for your application status.');
 else message('Your partner account is verified. The secure partner workspace is not yet connected.');
 await showSelfDeletion();
}
async function showSelfDeletion(){
 const subject=auth?.currentUser,openedScreen=screen;
 let response;try{response=await request('account-deletion')}catch{return}
 if(!subject||auth.currentUser!==subject||screen!==openedScreen||!['apply','application-status','founder-applications'].includes(screen))return;
 if(!response||!Object.hasOwn(response,'request'))return;
 const r=response.request;
 if(r){const note=document.createElement('p');note.textContent=r.status==='under_review'?'Account deletion request under review. No data has been erased.':'Account deletion request received. No data has been erased.';actions.append(note);return}
 button('Request account and data deletion',async()=>{
  if(auth.currentUser!==subject||screen!==openedScreen)return;
  if(!confirm('Submit an account and data deletion request for authorized review? This does not immediately delete your account or records. Recent sign-in is required.'))return;
  const result=await request('',{type:'requestAccountDeletion'});
  if(!['requested','under_review'].includes(result?.request?.status))throw Error('Unverified');
  await afterLogin();message('Your account deletion request is recorded for review. No data has been erased.');
 });
}
async function refreshQueue(){
 const value=await request('applications'),list=el('applications');list.replaceChildren();list.hidden=false;
 if(!value.applications.length){list.textContent='No pending applications.';return}
 for(const record of value.applications){
  const row=document.createElement('div');row.className='application';
  const name=document.createElement('strong');name.textContent=record.name;row.append(name);
  for(const decision of ['approve','reject']){const b=document.createElement('button');b.type='button';b.textContent=decision==='approve'?'Approve application':'Reject application';b.addEventListener('click',()=>run(async()=>{await request('',{type:'review',uid:record.uid,decision});await refreshQueue();message('Review recorded.')}));row.append(b)}
  list.append(row);
 }
}
async function run(action){
 if(busy)return;busy=true;for(const b of document.querySelectorAll('button'))b.disabled=true;
 try{await action()}catch(e){
  if(e.code==='auth/multi-factor-auth-required'){resolver=sdk.getMultiFactorResolver(auth,e);render('mfa-challenge')}
  else if(e.code==='auth/user-disabled')render('account-restricted');
  else if(e.code==='AUTH_REQUIRED'||e.code==='auth/id-token-expired')render('session-expired');
  else if(e.status===403){message('Access denied or recent verification required. Sign in again using your authorized account.')}
  else message('Unable to complete the request. Check your details or try again later.');
 }finally{busy=false;for(const b of document.querySelectorAll('button'))b.disabled=false;el('password').value='';el('otp').value=''}
}
form.addEventListener('submit',event=>{
 event.preventDefault();const email=el('email').value.trim(),password=el('password').value,otp=el('otp').value,name=el('full-name').value;
 run(async()=>{
  switch(screen){
   case 'partner-signup':{mode='partner';const u=await sdk.createUserWithEmailAndPassword(auth,email,password);await sdk.sendEmailVerification(u.user);render('verify-email');break}
   case 'partner-login':case 'admin-login':await sdk.signInWithEmailAndPassword(auth,email,password);await afterLogin();break;
   case 'forgot-password':try{await sdk.sendPasswordResetEmail(auth,email)}catch{}message('If the address is eligible, a password reset email will be sent.');break;
   case 'reset-password':await sdk.confirmPasswordReset(auth,resetCode,password);resetCode=undefined;loginScreen(mode);message('Password reset complete. Sign in again.');break;
   case 'mfa-challenge':{const hint=resolver?.hints.find(h=>h.factorId==='totp');if(!hint)throw Error('Unsupported factor');await resolver.resolveSignIn(sdk.TotpMultiFactorGenerator.assertionForSignIn(hint.uid,otp));resolver=undefined;await afterLogin();break}
   case 'mfa-setup':{if(!secret)throw Error('Missing setup key');await sdk.multiFactor(auth.currentUser).enroll(sdk.TotpMultiFactorGenerator.assertionForEnrollment(secret,otp),'DigiRise authenticator');secret=undefined;await sdk.signOut(auth);loginScreen('founder');message('Authenticator enrolled. Sign in again with your second factor.');break}
   case 'apply':await request('',{type:'apply',name});await afterLogin();break;
  }
 });
});
async function init(){
 try{
  const r=await fetch('/api/identity?view=config',{cache:'no-store',credentials:'omit',redirect:'error'});
  if(!r.ok){render('disabled');return}
  const config=await r.json();
  const [{initializeApp},mod]=await Promise.all([import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js'),import('https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js')]);
  sdk=mod;auth=sdk.getAuth(initializeApp(config,'digirise-identity-v3'));
  await sdk.setPersistence(auth,sdk.inMemoryPersistence);
  startIdentityPwa();
  const params=new URLSearchParams(location.search),action=params.get('mode'),code=params.get('oobCode');
  if(action&&code){history.replaceState(null,'',location.pathname);if(action==='resetPassword'){await sdk.verifyPasswordResetCode(auth,code);resetCode=code;render('reset-password');return}if(action==='verifyEmail'){await sdk.applyActionCode(auth,code);loginScreen();message('Email verified. Sign in to continue.');return}}
  loginScreen(params.get('role')==='founder'?'founder':'partner');
 }catch{render('disabled')}
}
init();
