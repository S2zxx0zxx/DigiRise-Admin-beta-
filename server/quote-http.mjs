import {FinanceError,principal} from './finance.mjs';
import {requireFounder} from './checkout-intent.mjs';
import {isolatedStaging} from './staging.mjs';
import {CATALOG_SHA} from './catalog/approved-catalog.mjs';
import {parseQuoteCommand,quoteContext,quotePreview,quoteCommand,quoteCommandResult} from './quote-approval.mjs';
const MAX_BODY=24_576;
export function quoteHandler({env=process.env,getProvider,now=Date.now}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('Vary','Authorization');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
  const reply=(status,data)=>res.status(status).json(data);
  try{
   if(env.DR_OS_V3_QUOTE_APPROVAL_ENABLED!=='1'||env.DR_OS_V3_BUSINESS_ENABLED!=='1'||!isolatedStaging(env)||!env.DR_FOUNDER_UID||env.DR_APPROVED_CHECKOUT_CATALOG_SHA256!==CATALOG_SHA)throw new FinanceError(503,'QUOTE_APPROVAL_NOT_ENABLED');
   if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');throw new FinanceError(405,'METHOD_NOT_ALLOWED')}
   const bearer=req.headers?.authorization;
   if(typeof bearer!=='string'||bearer.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(bearer))throw new FinanceError(401,'AUTH_REQUIRED');
   let input;
   if(req.method==='GET'&&typeof req.query?.leadId!=='string')throw new FinanceError(400,'INVALID_LEAD');
   if(req.method==='POST'){
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))throw new FinanceError(415,'JSON_REQUIRED');
    const length=Number(req.headers?.['content-length']||0);if(!Number.isSafeInteger(length)||length<0||length>MAX_BODY)throw new FinanceError(413,'BODY_TOO_LARGE');
    try{
     const body=req.body;
     if(Buffer.byteLength(typeof body==='string'?body:JSON.stringify(body)||'')>MAX_BODY)throw new FinanceError(413,'BODY_TOO_LARGE');
     input=parseQuoteCommand(typeof body==='string'?JSON.parse(body):body);
    }catch(e){if(e instanceof FinanceError)throw e;throw new FinanceError(400,'INVALID_JSON')}
   }
   const provider=await getProvider();let token;try{token=await provider.verify(bearer.slice(7))}catch{throw new FinanceError(401,'AUTH_REQUIRED')}
   const actor=principal(token,env.DR_FOUNDER_UID,now());requireFounder(actor);
   if(req.method==='GET')return reply(200,quoteContext(await provider.read(),actor,req.query.leadId,now()));
   if(input.action==='preview')return reply(200,quotePreview(await provider.read(),actor,input,now()));
   const t=now(),committed=await provider.atomic(s=>quoteCommand(s,actor,input,t));
   return reply(200,quoteCommandResult(committed,actor,input,t));
  }catch(e){return reply(e instanceof FinanceError?e.status:503,{error:e instanceof FinanceError?e.code:'QUOTE_APPROVAL_UNAVAILABLE'})}
 };
}
