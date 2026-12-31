import {isolatedStaging} from './staging.mjs';
import {FinanceError,principal} from './finance.mjs';
import {parseBusinessCommand} from './business.mjs';
import {createWorkloadGate} from './workload.mjs';
const views=new Set(['overview','profile','catalog','deals','clients','announcements','inbox','partners','payments','destination','payouts','resources','rewards','audit']);
const cursorRx=/^[A-Za-z0-9_-]{1,128}$/;
export function businessHandler({env=process.env,getProvider,now=Date.now,admit=createWorkloadGate()}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('Vary','Authorization');res.setHeader('X-Content-Type-Options','nosniff');
  const reply=(status,data)=>res.status(status).json(data);
  try{
   if(env.DR_OS_V3_BUSINESS_ENABLED!=='1'||!env.DR_FOUNDER_UID||!isolatedStaging(env))throw new FinanceError(503,'BUSINESS_NOT_ENABLED');
   if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');throw new FinanceError(405,'METHOD_NOT_ALLOWED')}
   const bearer=req.headers?.authorization;
   if(typeof bearer!=='string'||bearer.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(bearer))throw new FinanceError(401,'AUTH_REQUIRED');
   let command;
   const query=req.query||{};
   if(req.method==='GET'){
    if(!views.has(query.view)||Object.keys(query).some(k=>!['view','cursor'].includes(k))||(query.cursor!==undefined&&(typeof query.cursor!=='string'||!cursorRx.test(query.cursor)||['__proto__','constructor','prototype'].includes(query.cursor))))throw new FinanceError(400,'INVALID_VIEW');
   }else if(Object.keys(query).length)throw new FinanceError(400,'INVALID_VIEW');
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
    return reply(200,await admit('read',actor.uid,()=>provider.read(actor,query.view,query.cursor)));
   }
   await admit('write',actor.uid,()=>provider.write(actor,command,now()));return reply(200,{operationId:command.id,accepted:true});
  }catch(error){if(error instanceof FinanceError&&error.status===429)res.setHeader('Retry-After','2');return reply(error instanceof FinanceError?error.status:503,{error:error instanceof FinanceError?error.code:'BUSINESS_UNAVAILABLE'})}
 };
}
