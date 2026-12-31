import {FinanceError} from './finance.mjs';
import {isolatedStaging} from './staging.mjs';
import {parseSignedEvent} from './razorpay-evidence.mjs';
export function razorpayHandler({env=process.env,getProvider}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
  const reply=(status,data)=>res.status(status).json(data);
  try{
   if(env.DR_OS_V3_RAZORPAY_ENABLED!=='1'||!isolatedStaging(env)||!/^rzp_test_[A-Za-z0-9]+$/.test(env.DR_RAZORPAY_KEY_ID||'')||!env.DR_RAZORPAY_KEY_SECRET||!env.DR_RAZORPAY_WEBHOOK_SECRET)throw new FinanceError(503,'WEBHOOK_NOT_ENABLED');
   if(req.method!=='POST'){res.setHeader('Allow','POST');throw new FinanceError(405,'METHOD_NOT_ALLOWED')}
   const length=Number(req.headers?.['content-length']||0);if(!Number.isSafeInteger(length)||length<0||length>65536)throw new FinanceError(413,'BODY_TOO_LARGE');
   if(!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))throw new FinanceError(415,'JSON_REQUIRED');
   // Read raw stream only; never reconstruct signed bytes from parsed JSON.
   let n=0;const chunks=[];
   for await(const chunk of req){const data=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);n+=data.length;if(n>65536)throw new FinanceError(413,'BODY_TOO_LARGE');chunks.push(data)}
   const event=parseSignedEvent(Buffer.concat(chunks,n),req.headers?.['x-razorpay-signature'],env.DR_RAZORPAY_WEBHOOK_SECRET);
   if(event.kind==='ignored')return reply(200,{received:true});
   const provider=await getProvider();await provider.reconcile(event);
   return reply(200,{received:true});
  }catch(error){return reply(error instanceof FinanceError?error.status:503,{error:error instanceof FinanceError?error.code:'WEBHOOK_UNAVAILABLE'})}
 };
}
