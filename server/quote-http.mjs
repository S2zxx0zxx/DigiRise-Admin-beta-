import {FinanceError,principal} from './finance.mjs';
import {requireFounder} from './checkout-intent.mjs';
import {isolatedStaging} from './staging.mjs';
import {CATALOG_SHA} from './catalog/approved-catalog.mjs';
import {parseQuoteCommand,quoteContext,quotePreview,quoteCommand,quoteCommandResult} from './quote-approval.mjs';
import {payuTestAdmission,payuTestHandoffAdmission} from './payu-test-checkout.mjs';
import {parseDraftCommand,commercialDocumentDraft} from './commercial-documents.mjs';
const MAX_BODY=24_576;
function sandboxPreviewAdmitted(env,req){
 try{const c=payuTestAdmission(env),u=new URL(c.origin);return u.protocol==='https:'&&u.origin===c.origin&&!u.port&&!u.username&&!u.password&&u.hostname.endsWith('.digiriseindia.tech')&&u.hostname!=='www.digiriseindia.tech'&&/(?:^|[.-])(?:staging|test|sandbox)(?:[.-]|$)/.test(u.hostname)&&req.headers?.host?.toLowerCase()===u.host.toLowerCase()}catch{return false}
}
export function quoteHandler({env=process.env,getProvider,writeDraft,now=Date.now}){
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
     const parsed=typeof body==='string'?JSON.parse(body):body;
     input=['previewDocumentDraft','writeDocumentDraft'].includes(parsed?.action)?parseDraftCommand(parsed):parseQuoteCommand(parsed);
    }catch(e){if(e instanceof FinanceError)throw e;throw new FinanceError(400,'INVALID_JSON')}
   }
   const provider=await getProvider();let token;try{token=await provider.verify(bearer.slice(7))}catch{throw new FinanceError(401,'AUTH_REQUIRED')}
   const actor=principal(token,env.DR_FOUNDER_UID,now());requireFounder(actor);
   if(req.method==='GET'){const payuPreview=sandboxPreviewAdmitted(env,req);let payuHandoff=false;if(payuPreview){try{payuTestHandoffAdmission(env);payuHandoff=true}catch{}}return reply(200,quoteContext(await provider.read(),actor,req.query.leadId,now(),{payuPreview,payuHandoff,payuSelected:env.DR_OS_V3_PAYU_TEST_ENABLED==='1'}));}
   if(['previewDocumentDraft','writeDocumentDraft'].includes(input.action)){
    const draft=commercialDocumentDraft(await provider.read(),actor,input,now());
    if(input.action==='previewDocumentDraft')return reply(200,draft);
    if(env.DR_OS_V3_DOCS_DRAFT_ENABLED!=='1'||typeof writeDraft!=='function')throw new FinanceError(503,'DOCS_DRAFT_NOT_ENABLED');
    if(input.expectedDigest!==draft.digest)throw new FinanceError(409,'DOCUMENT_REVIEW_CHANGED');
    const result=await writeDraft(input.fileId,draft);return reply(200,result);
   }
   if(input.action==='preview')return reply(200,quotePreview(await provider.read(),actor,input,now()));
   const t=now(),committed=await provider.atomic(s=>quoteCommand(s,actor,input,t));
   return reply(200,quoteCommandResult(committed,actor,input,t));
  }catch(e){return reply(e instanceof FinanceError?e.status:503,{error:e instanceof FinanceError?e.code:'QUOTE_APPROVAL_UNAVAILABLE'})}
 };
}
