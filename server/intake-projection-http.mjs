import {isolatedStaging} from './staging.mjs';
import {FinanceError} from './finance.mjs';
import {validProjectionSecret,verifyProjectionEnvelope} from './intake-projection.mjs';
const MAX_BODY=40_960;
export function intakeProjectionHandler({env=process.env,getProvider,now=Date.now}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');
  const reply=(status,data)=>res.status(status).json(data);
  try{
   if(env.DR_OS_V3_INTAKE_PROJECTION_ENABLED!=='1'||env.DR_OS_V3_BUSINESS_ENABLED!=='1'||!isolatedStaging(env)||!validProjectionSecret(env.DR_PORTAL_PROJECTION_SECRET))throw new FinanceError(503,'PROJECTION_NOT_ENABLED');
   if(req.method!=='POST'){res.setHeader('Allow','POST');throw new FinanceError(405,'METHOD_NOT_ALLOWED')}
   if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))throw new FinanceError(415,'JSON_REQUIRED');
   // No browser access or cross-origin response; this is a server-only receiver.
   if(req.headers?.origin!==undefined)throw new FinanceError(403,'SERVER_ONLY');
   const length=Number(req.headers?.['content-length']||0);
   if(!Number.isSafeInteger(length)||length<0||length>MAX_BODY)throw new FinanceError(413,'BODY_TOO_LARGE');
   let body;
   try{
    const raw=req.body;
    if(typeof raw==='string'&&Buffer.byteLength(raw)>MAX_BODY)throw new FinanceError(413,'BODY_TOO_LARGE');
    body=typeof raw==='string'?JSON.parse(raw):raw;
    if(Buffer.byteLength(JSON.stringify(body)||'')>MAX_BODY)throw new FinanceError(413,'BODY_TOO_LARGE');
   }catch(e){if(e instanceof FinanceError)throw e;throw new FinanceError(400,'INVALID_JSON')}
   const timestamp=now(),projection=verifyProjectionEnvelope(body,env.DR_PORTAL_PROJECTION_SECRET,timestamp);
   const provider=await getProvider();
   await provider.project(projection,timestamp);
   // Acknowledgment occurs only after the authorized atomic database write or
   // exact idempotent receipt; do not return private record or credentials.
   return reply(200,{ok:true,reference:projection.reference,jobId:projection.jobId});
  }catch(e){return reply(e instanceof FinanceError?e.status:503,{ok:false,error:e instanceof FinanceError?e.code:'PROJECTION_UNAVAILABLE'})}
 };
}
