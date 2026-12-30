import {isolatedStaging} from './staging.mjs';
import {FinanceError,principal} from './finance.mjs';
import {parseBusinessCommand} from './business.mjs';
export function businessHandler({env=process.env,getProvider,now=Date.now}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('Vary','Authorization');res.setHeader('X-Content-Type-Options','nosniff');
  const reply=(status,data)=>res.status(status).json(data);
  try{
   if(env.DR_OS_V3_BUSINESS_ENABLED!=='1'||!env.DR_FOUNDER_UID||!isolatedStaging(env))throw new FinanceError(503,'BUSINESS_NOT_ENABLED');
   if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');throw new FinanceError(405,'METHOD_NOT_ALLOWED')}
   const bearer=req.headers?.authorization;
   if(typeof bearer!=='string'||bearer.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(bearer))throw new FinanceError(401,'AUTH_REQUIRED');
   let command;
   if(req.method==='POST'){
    const length=Number(req.headers?.['content-length']||0);
    if(!Number.isSafeInteger(length)||length<0||length>4096)throw new FinanceError(413,'BODY_TOO_LARGE');
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))throw new FinanceError(415,'JSON_REQUIRED');
    try{
     if(typeof req.body==='string'&&Buffer.byteLength(req.body)>4096)throw new FinanceError(413,'BODY_TOO_LARGE');
     const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
     if(Buffer.byteLength(JSON.stringify(body)||'')>4096)throw new FinanceError(413,'BODY_TOO_LARGE');
     command=parseBusinessCommand(body);
    }catch(e){if(e instanceof FinanceError)throw e;throw new FinanceError(400,'INVALID_JSON')}
   }
   const provider=await getProvider();let token;try{token=await provider.verify(bearer.slice(7))}catch{throw new FinanceError(401,'AUTH_REQUIRED')}
   const actor=principal(token,env.DR_FOUNDER_UID,now());
   if(req.method==='GET'){
    if(typeof req.query?.view!=='string'||(req.query.cursor!==undefined&&typeof req.query.cursor!=='string'))throw new FinanceError(400,'INVALID_VIEW');
    return reply(200,await provider.read(actor,req.query.view,req.query.cursor));
   }
   await provider.write(actor,command,now());return reply(200,{operationId:command.id,accepted:true});
  }catch(error){return reply(error instanceof FinanceError?error.status:503,{error:error instanceof FinanceError?error.code:'BUSINESS_UNAVAILABLE'})}
 };
}
