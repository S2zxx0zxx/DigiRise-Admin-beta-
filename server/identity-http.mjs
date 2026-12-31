import {isolatedStaging} from './staging.mjs';
import {FinanceError} from './finance.mjs';
import {identityActor,parseIdentityCommand} from './identity.mjs';
export function identityHandler({getProvider,env=process.env,now=Date.now}){
 return async(req,res)=>{
  for(const [k,v] of Object.entries({'Cache-Control':'private, no-store, max-age=0','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Vary':'Authorization'}))res.setHeader(k,v);
  const reply=(status,data)=>res.status(status).json(data);
  try{
   if(env.DR_OS_V3_IDENTITY_ENABLED!=='1'||!isolatedStaging(env))throw new FinanceError(503,'IDENTITY_NOT_ENABLED');
   if(!env.DR_FOUNDER_UID||!env.DR_FIREBASE_PROJECT_ID)throw new FinanceError(503,'IDENTITY_NOT_CONFIGURED');
   if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');throw new FinanceError(405,'METHOD_NOT_ALLOWED')}
   const bearer=req.headers?.authorization;
   if(req.method==='GET'&&req.query?.view==='config'&&!bearer){
    let config;try{config=JSON.parse(env.DR_FIREBASE_WEB_CONFIG_JSON)}catch{throw new FinanceError(503,'IDENTITY_NOT_CONFIGURED')}
    if(!config||config.projectId!==env.DR_FIREBASE_PROJECT_ID||typeof config.apiKey!=='string'||typeof config.authDomain!=='string'||typeof config.appId!=='string')throw new FinanceError(503,'IDENTITY_NOT_CONFIGURED');
    // Explicit projection only; never leak other environment or input fields.
    return reply(200,{apiKey:config.apiKey,authDomain:config.authDomain,projectId:config.projectId,appId:config.appId});
   }
   if(typeof bearer!=='string'||bearer.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(bearer))throw new FinanceError(401,'AUTH_REQUIRED');
   let input;
   if(req.method==='POST'){
    const length=Number(req.headers?.['content-length']||0);
    if(!Number.isSafeInteger(length)||length<0||length>2048)throw new FinanceError(413,'BODY_TOO_LARGE');
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))throw new FinanceError(415,'JSON_REQUIRED');
    try{
     if(typeof req.body==='string'&&Buffer.byteLength(req.body)>2048)throw new FinanceError(413,'BODY_TOO_LARGE');
     const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
     if(Buffer.byteLength(JSON.stringify(body)||'')>2048)throw new FinanceError(413,'BODY_TOO_LARGE');
     input=parseIdentityCommand(body);
    }catch(e){if(e instanceof FinanceError)throw e;throw new FinanceError(400,'INVALID_JSON')}
   }
   const provider=await getProvider();
   let token;try{token=await provider.verify(bearer.slice(7))}catch{throw new FinanceError(401,'AUTH_REQUIRED')}
   const actor=identityActor(token,env.DR_FOUNDER_UID,now());
   const deletionView=req.method==='GET'&&['account-deletion','account-deletion-review'].includes(req.query?.view);
   const deletionCommand=req.method==='POST'&&['requestAccountDeletion','acknowledgeDeletionRequest'].includes(input.type);
   if(deletionView||deletionCommand){
    if(env.DR_OS_V3_DELETION_REQUEST_ENABLED!=='1')throw new FinanceError(503,'DELETION_REQUEST_NOT_ENABLED');
    const age=now()/1000-token.auth_time,recent=Number.isFinite(age)&&age>=-30&&age<=300;
    const stepped={...actor,recent};
    if(req.method==='GET'&&req.query.view==='account-deletion'){
     return reply(200,await provider.deletionStatus(stepped));
    }
    if(!recent)throw new FinanceError(403,'RECENT_AUTH_REQUIRED');
    if(req.method==='GET'){
     if(actor.role!=='founder')throw new FinanceError(403,'ROLE_FORBIDDEN');
     return reply(200,await provider.deletionQueue(stepped));
    }
    if(input.type==='acknowledgeDeletionRequest'&&actor.role!=='founder')throw new FinanceError(403,'ROLE_FORBIDDEN');
    return reply(200,await provider.mutateDeletion(stepped,input,now()));
   }
   if(req.method==='GET')return reply(200,req.query?.view==='applications'?await provider.queue(actor):await provider.status(actor));
   if(input.type==='revokeSelfSessions'){
    const age=now()/1000-token.auth_time;
    if(!Number.isFinite(age)||age< -30||age>300)throw new FinanceError(403,'RECENT_AUTH_REQUIRED');
    if(typeof provider.revokeSelfSessions!=='function')throw new FinanceError(503,'SESSION_REVOCATION_UNAVAILABLE');
    await provider.revokeSelfSessions(actor.uid);return reply(200,{status:'sessions_revoked'});
   }
   return reply(200,await provider.mutate(actor,input,now()));
  }catch(error){return reply(error instanceof FinanceError?error.status:503,{error:error instanceof FinanceError?error.code:'IDENTITY_UNAVAILABLE'})}
 };
}
