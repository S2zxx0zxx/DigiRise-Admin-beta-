import {FinanceError,principal} from './finance.mjs';
export function provisioningHandler({getProvider,env=process.env,now=Date.now}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Vary','Authorization');
  const reply=(status,data)=>res.status(status).json(data);
  try{
   if(env.DR_OS_V3_PROVISION_ENABLED!=='1'||!env.DR_FOUNDER_UID||!env.DR_OS_V3_STAGING_PROJECT_ID||env.DR_OS_V3_STAGING_PROJECT_ID!==env.DR_FIREBASE_PROJECT_ID)throw new FinanceError(503,'PROVISIONING_NOT_ENABLED');
   if(req.method!=='POST'){res.setHeader('Allow','POST');throw new FinanceError(405,'METHOD_NOT_ALLOWED')}
   const bearer=req.headers?.authorization;
   if(typeof bearer!=='string'||bearer.length>8192||!/^Bearer [A-Za-z0-9._-]+$/.test(bearer))throw new FinanceError(401,'AUTH_REQUIRED');
   if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))throw new FinanceError(415,'JSON_REQUIRED');
   const length=Number(req.headers?.['content-length']||0);if(!Number.isSafeInteger(length)||length<0||length>1024)throw new FinanceError(413,'BODY_TOO_LARGE');
   if(typeof req.body==='string'&&Buffer.byteLength(req.body)>1024)throw new FinanceError(413,'BODY_TOO_LARGE');
   let body;try{body=typeof req.body==='string'?JSON.parse(req.body):req.body}catch{throw new FinanceError(400,'INVALID_JSON')}
   if(!body||Object.keys(body).length!==1||typeof body.uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(body.uid)||['constructor','prototype','__proto__'].includes(body.uid))throw new FinanceError(400,'INVALID_UID');
   const provider=await getProvider();let token;try{token=await provider.verify(bearer.slice(7))}catch{throw new FinanceError(401,'AUTH_REQUIRED')}
   const actor=principal(token,env.DR_FOUNDER_UID,now());
   if(actor.role!=='founder'||actor.recent!==true)throw new FinanceError(403,'RECENT_FOUNDER_AUTH_REQUIRED');
   return reply(200,await provider.provision(actor,body.uid,env.DR_FOUNDER_UID));
  }catch(e){return reply(e instanceof FinanceError?e.status:503,{error:e instanceof FinanceError?e.code:'PROVISIONING_UNAVAILABLE'})}
 };
}
