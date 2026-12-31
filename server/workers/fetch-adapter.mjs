// Staging transport only. Reuse the original handlers and their authorization,
// isolated-Firebase policy, financial logic and raw webhook verification.
const LIMITS=Object.freeze({business:4096,checkout:2048,'payu-checkout':2048,'payu-handoff':2048,'payu-callback':16384,'payu-return':16384,finance:4096,'guest-payment':2048,guest:2048,identity:2048,'intake-projection':40960,provision:1024,quote:24576,'razorpay-webhook':65536});
const security=Object.freeze({'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; sandbox"});
function error(status,code){return new Response(JSON.stringify({error:code}),{status,headers:{...security,'Content-Type':'application/json; charset=utf-8'}})}
class TransportError extends Error{constructor(status,code){super(code);this.status=status;this.code=code}}
function fail(status,code){throw new TransportError(status,code)}
function queryOf(url){
 if(url.search.length>4096)fail(414,'QUERY_TOO_LARGE');
 const query=Object.create(null);let count=0;
 for(const [k,v] of url.searchParams){if(++count>16||k.length>100||v.length>2048||Object.hasOwn(query,k)||['__proto__','prototype','constructor'].includes(k))fail(400,'INVALID_QUERY');query[k]=v}
 return query;
}
async function boundedBody(request,cap){
 const length=request.headers.get('content-length');
 if(length!==null&&(!/^\d+$/.test(length)||!Number.isSafeInteger(Number(length))||Number(length)>cap))fail(413,'BODY_TOO_LARGE');
 if(!request.body){if(length!==null&&Number(length)!==0)fail(400,'BODY_LENGTH_MISMATCH');return Buffer.alloc(0)}
 const reader=request.body.getReader();let n=0;const chunks=[];
 try{
  for(;;){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>cap){await reader.cancel().catch(()=>{});fail(413,'BODY_TOO_LARGE')}chunks.push(Buffer.from(value))}
 }catch(e){if(e instanceof TransportError)throw e;fail(400,'INVALID_BODY')}finally{reader.releaseLock()}
 if(length!==null&&Number(length)!==n)fail(400,'BODY_LENGTH_MISMATCH');
 return Buffer.concat(chunks,n);
}
function responseFacade(){
 const headers=new Headers(security);let status=200,answer;
 const facade={setHeader(k,v){headers.set(k,v)},status(s){status=s;return facade},json(data){if(answer)throw Error('Duplicate response');headers.set('Content-Type','application/json; charset=utf-8');answer=new Response(JSON.stringify(data),{status,headers});return answer},send(bytes){if(answer||!Buffer.isBuffer(bytes))throw Error('Invalid binary response');answer=new Response(bytes,{status,headers});return answer}};
 return {facade,result(){return answer}};
}
export function createPortalFetch(handlers,{enabled=()=>false}={}){
 return async function fetchPortal(request,env){
  try{
   const url=new URL(request.url);const match=/^\/api\/([a-z-]+)$/.exec(url.pathname);const name=match?.[1];
   if(!name||!Object.hasOwn(LIMITS,name)||!Object.hasOwn(handlers,name))return error(404,'NOT_FOUND');
   if(!enabled(env))return error(503,'WORKERS_CANDIDATE_DISABLED');
   const query=queryOf(url);const headers=Object.fromEntries(request.headers);
   // Use the actual edge URL authority, never a forwarding header or client-supplied conflicting host.
   if(headers.host&&headers.host.toLowerCase()!==url.host.toLowerCase())return error(403,'ORIGIN_FORBIDDEN');
   headers.host=url.host;
   if(headers['content-encoding']&&headers['content-encoding'].toLowerCase()!=='identity')return error(415,'CONTENT_ENCODING_UNSUPPORTED');
   const raw=await boundedBody(request,LIMITS[name]);
   if(raw.length&&request.method!=='POST')return error(400,'INVALID_BODY');
   const webhook=name==='razorpay-webhook';let body;
   if(!webhook&&raw.length){try{body=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw)}catch{return error(400,'INVALID_JSON')}}
   const req={method:request.method,headers,query,body,async *[Symbol.asyncIterator](){if(raw.length)yield raw}};
   const {facade,result}=responseFacade();await handlers[name](req,facade,...(name==='payu-checkout'||name==='payu-callback'||name==='payu-handoff'||name==='payu-return'?[env]:[]));const response=result();if(!(response instanceof Response))return error(503,'HANDLER_UNAVAILABLE');
   const output=new Headers(response.headers);for(const [k,v] of Object.entries(security))if(!output.has(k)||k==='Cache-Control')output.set(k,v);
   return new Response(response.body,{status:response.status,headers:output});
  }catch(e){return e instanceof TransportError?error(e.status,e.code):error(503,'HANDLER_UNAVAILABLE')}
 }
}
