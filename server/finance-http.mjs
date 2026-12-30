import {isolatedStaging} from './staging.mjs';
import {FinanceError,parseCommand,principal} from './finance.mjs';
export function financeHandler({getProvider,env=process.env,now=Date.now}){
  return async function(req,res){
    res.setHeader('Cache-Control','private, no-store, max-age=0');
    res.setHeader('Pragma','no-cache');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('Vary','Authorization');
    const respond=(status,body)=>res.status(status).json(body);
    try{
      if(env.DR_OS_V3_FINANCE_ENABLED!=='1'||!isolatedStaging(env))throw new FinanceError(503,'FINANCE_NOT_ENABLED');
      if(!env.DR_FOUNDER_UID)throw new FinanceError(503,'FINANCE_NOT_CONFIGURED');
      if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');throw new FinanceError(405,'METHOD_NOT_ALLOWED')}
      const auth=req.headers?.authorization;
      if(typeof auth!=='string'||auth.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(auth))throw new FinanceError(401,'AUTH_REQUIRED');
      let command;
      if(req.method==='POST'){
        const length=Number(req.headers?.['content-length']||0);
        if(!Number.isSafeInteger(length)||length<0||length>4096)throw new FinanceError(413,'BODY_TOO_LARGE');
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))throw new FinanceError(415,'JSON_REQUIRED');
        let body=req.body;
        try{
          if(typeof body==='string'){if(Buffer.byteLength(body)>4096)throw new FinanceError(413,'BODY_TOO_LARGE');body=JSON.parse(body)}
          if(Buffer.byteLength(JSON.stringify(body)||'')>4096)throw new FinanceError(413,'BODY_TOO_LARGE');
        }catch(error){if(error instanceof FinanceError)throw error;throw new FinanceError(400,'INVALID_JSON')}
        command=parseCommand(body);
      }
      const provider=await getProvider();
      let token;
      try{token=await provider.verify(auth.slice(7))}catch{throw new FinanceError(401,'AUTH_REQUIRED')}
      const actor=principal(token,env.DR_FOUNDER_UID,now());
      if(req.method==='GET'){
        const partnerId=req.query?.partnerId;
        if(typeof partnerId!=='string')throw new FinanceError(400,'INVALID_ID');
        return respond(200,await provider.read(actor,partnerId));
      }
      return respond(200,await provider.write(actor,command));
    }catch(error){
      if(error instanceof FinanceError)return respond(error.status,{error:error.code});
      // Never return provider exceptions, credentials, paths or private records.
      return respond(503,{error:'FINANCE_UNAVAILABLE'});
    }
  };
}
