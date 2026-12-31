import {FinanceError,principal} from './finance.mjs';
import {isolatedStaging} from './staging.mjs';
import {makeGuestToken,hashGuestToken,projectIdFor,issueGuestGrant,onboardGuestProject,exchangeGuestGrant,revokeGuestAccess,logoutGuest,guestView,guestDocument,guestSessionSeconds,founderProjectView,advanceGuestProject,reviewProjectDocument,publishProjectDocument,withdrawProjectDocument,manageProjectOperations} from './guest-access.mjs';
const COOKIE='__Host-digirise_guest';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
function sessionHash(req){
 const cookie=req.headers?.cookie;
 if(typeof cookie!=='string'||cookie.length>8192)fail(401,'GUEST_ACCESS_REQUIRED');
 const parts=cookie.split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));
 if(parts.length!==1)fail(401,'GUEST_ACCESS_REQUIRED');
 return hashGuestToken(parts[0].slice(COOKIE.length+1));
}
const cookie=(value,seconds)=>COOKIE+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+seconds;
function originConfig(raw){
 try{const u=new URL(raw);if(u.protocol!=='https:'||u.origin!==raw||u.username||u.password)fail(503,'GUEST_NOT_ENABLED');return u.origin}catch{fail(503,'GUEST_NOT_ENABLED')}
}
function body(req){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))fail(415,'JSON_REQUIRED');
 const length=Number(req.headers?.['content-length']||0);if(!Number.isSafeInteger(length)||length<0||length>2048)fail(413,'BODY_TOO_LARGE');
 try{const text=typeof req.body==='string'?req.body:JSON.stringify(req.body);if(!text||Buffer.byteLength(text)>2048)fail(413,'BODY_TOO_LARGE');return JSON.parse(text)}catch(e){if(e instanceof FinanceError)throw e;fail(400,'INVALID_JSON')}
}
export function guestHandler({env=process.env,getProvider,getPdf,inspectPdf,now=Date.now,generate=makeGuestToken}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('Vary','Cookie, Authorization');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('X-Robots-Tag','noindex, nofollow');res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; sandbox");
  const reply=(code,data)=>res.status(code).json(data);
  try{
   if(env.DR_OS_V3_GUEST_ENABLED!=='1'||!isolatedStaging(env)||!env.DR_FOUNDER_UID)fail(503,'GUEST_NOT_ENABLED');
   const origin=originConfig(env.DR_OS_V3_GUEST_ORIGIN);
   if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');fail(405,'METHOD_NOT_ALLOWED')}
   const q=req.query||{};
   if(req.method==='GET'){
    // No project/customer/token selectors in a guest URL. An authorized session
    // supplies the only project object. Cross-site requests cannot read data.
    if(['cross-site','same-site'].includes(req.headers?.['sec-fetch-site'])||(req.headers?.origin&&req.headers.origin!==origin))fail(403,'ORIGIN_FORBIDDEN');
    const isStatus=exact(q,['action'])&&q.action==='status';
    const isDocument=exact(q,['action','documentId'])&&q.action==='document'&&typeof q.documentId==='string';
    if(!isStatus&&!isDocument)fail(400,'INVALID_GUEST_ACTION');
    const hash=sessionHash(req),p=await getProvider();
    await p.rate(isStatus?'status':'document',now(),isStatus?180:30);
    if(isStatus)return reply(200,guestView(await p.read(),hash,now()));
    if(env.DR_OS_V3_GUEST_DRIVE_ENABLED!=='1')fail(503,'DOCUMENT_UNAVAILABLE');
    const doc=guestDocument(await p.read(),hash,q.documentId,now());
    const bytes=await getPdf(doc);
    const latest=guestDocument(await p.read(),hash,q.documentId,now());
    if(JSON.stringify(latest)!==JSON.stringify(doc))fail(409,'DOCUMENT_UNAVAILABLE');
    if(!Buffer.isBuffer(bytes)||bytes.length!==doc.byteLength)fail(503,'DOCUMENT_UNAVAILABLE');
    res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="DigiRise-document.pdf"');res.setHeader('Content-Length',String(bytes.length));
    return res.status(200).send(bytes);
   }
   if(req.headers?.origin!==origin||Object.keys(q).length!==0)fail(403,'ORIGIN_FORBIDDEN');
   const value=body(req),p=await getProvider();
   if(exact(value,['action','token'])&&value.action==='exchange'){
    const hash=hashGuestToken(value.token),rawSession=generate(),session=hashGuestToken(rawSession);
    await p.rate('exchange',now(),30);
    await p.atomic(state=>exchangeGuestGrant(state,hash,session,now()));
    res.setHeader('Set-Cookie',cookie(rawSession,guestSessionSeconds));
    return reply(200,{status:'authorized'});
   }
   if(exact(value,['action'])&&value.action==='logout'){
    let hash;try{hash=sessionHash(req)}catch{}
    if(hash){await p.rate('logout',now(),120);await p.atomic(state=>logoutGuest(state,hash,now()))}
    res.setHeader('Set-Cookie',cookie('',0));return reply(200,{status:'signed_out'});
   }
   const isOnboard=exact(value,['action','orderId'])&&value.action==='onboard';
   const isIssue=exact(value,['action','projectId'])&&value.action==='issue';
   const isRevoke=exact(value,['action','projectId'])&&value.action==='revoke';
   const isReview=exact(value,['action','orderId'])&&value.action==='review';
   const isMilestone=exact(value,['action','orderId','expectedRevision','milestoneId','status'])&&value.action==='milestone';
   const isProgress=exact(value,['action','orderId','expectedRevision','status'])&&value.action==='projectStatus';
   const isDocReview=exact(value,['action','orderId','expectedRevision','fileId','title','kind'])&&value.action==='reviewDocument';
   const isDocPublish=exact(value,['action','orderId','expectedRevision','fileId','title','kind','expectedSha256','confirmed'])&&value.action==='publishDocument';
   const isDocWithdraw=exact(value,['action','orderId','expectedRevision','documentId'])&&value.action==='withdrawDocument';
   const isAssignment=exact(value,['action','orderId','expectedRevision','partnerId','reason','confirmed'])&&value.action==='assignProject';
   const isInstruction=exact(value,['action','orderId','expectedRevision','message','confirmed'])&&value.action==='publishInstruction';
   const isWithdrawInstruction=exact(value,['action','orderId','expectedRevision','confirmed'])&&value.action==='withdrawInstruction';
   if(!isOnboard&&!isIssue&&!isRevoke&&!isReview&&!isMilestone&&!isProgress&&!isDocReview&&!isDocPublish&&!isDocWithdraw&&!isAssignment&&!isInstruction&&!isWithdrawInstruction)fail(400,'INVALID_GUEST_ACTION');
   const bearer=req.headers?.authorization;if(typeof bearer!=='string'||bearer.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(bearer))fail(401,'AUTH_REQUIRED');
   await p.rate('founder',now(),60);
   let decoded;try{decoded=await p.verify(bearer.slice(7))}catch{fail(401,'AUTH_REQUIRED')}
   const actor=principal(decoded,env.DR_FOUNDER_UID,now());
   if(isReview)return reply(200,founderProjectView(await p.read(),actor,value.orderId));
   if(isAssignment||isInstruction||isWithdrawInstruction){const state=await p.atomic(s=>manageProjectOperations(s,actor,value,now()));return reply(200,founderProjectView(state,actor,value.orderId))}
   if(isDocWithdraw){const state=await p.atomic(s=>withdrawProjectDocument(s,actor,value,now()));return reply(200,founderProjectView(state,actor,value.orderId))}
   if(isDocReview||isDocPublish){
    if(env.DR_OS_V3_GUEST_DRIVE_ENABLED!=='1'||typeof inspectPdf!=='function')fail(503,'DOCUMENT_UNAVAILABLE');
    reviewProjectDocument(await p.read(),actor,value);
    if(isDocPublish&&(value.confirmed!==true||typeof value.expectedSha256!=='string'||!/^[a-f0-9]{64}$/.test(value.expectedSha256)))fail(400,'INVALID_DOCUMENT');
    await p.rate('documentReview',now(),15);
    const metadata=await inspectPdf(value.fileId);
    if(isDocReview)return reply(200,{byteLength:metadata.byteLength,sha256:metadata.sha256,mimeType:metadata.mimeType});
    const state=await p.atomic(s=>publishProjectDocument(s,actor,value,metadata,now()));return reply(200,founderProjectView(state,actor,value.orderId));
   }
   if(isMilestone||isProgress){const state=await p.atomic(s=>advanceGuestProject(s,actor,value,now()));return reply(200,founderProjectView(state,actor,value.orderId))}
   if(isOnboard){await p.atomic(s=>onboardGuestProject(s,actor,value.orderId,now()));return reply(200,{status:'project_confirmed',projectId:projectIdFor(value.orderId)})}
   if(isRevoke){await p.atomic(s=>revokeGuestAccess(s,actor,value.projectId,now()));return reply(200,{status:'revoked'})}
   const raw=generate();await p.atomic(s=>issueGuestGrant(s,actor,value.projectId,hashGuestToken(raw),now()));
   // Fragment is never sent in HTTP URL; delivery to the intended customer is
   // a separate approved action. Raw token returned once, never stored.
   return reply(201,{status:'link_created',path:'/guest.html#'+raw,expiresInSeconds:900});
  }catch(e){
   if(e instanceof FinanceError&&e.status===429)res.setHeader('Retry-After','60');
   return reply(e instanceof FinanceError?e.status:503,{error:e instanceof FinanceError?e.code:'GUEST_UNAVAILABLE'});
  }
 };
}
