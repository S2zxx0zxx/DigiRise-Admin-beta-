// Only authenticated sandbox Verify Payment. No redirects, retries, capture or live fallback.
import {FinanceError} from './finance.mjs';
import {VERIFY_URL} from './payu-test-core.mjs';
export async function verifyPayuTestRequest(request,fetcher=fetch){
 if(request?.url!==VERIFY_URL||request.method!=='POST'||request.redirect!=='error'||typeof request.body!=='string'||Buffer.byteLength(request.body)>2048)throw new FinanceError(503,'PAYU_VERIFY_NOT_CONFIGURED');
 const form=new URLSearchParams(request.body);
 if([...form].length!==4||!['key','command','var1','hash'].every(k=>form.getAll(k).length===1)||form.get('command')!=='verify_payment'||!/^drp_[a-f0-9]{20}$/.test(form.get('var1'))||! /^[a-f0-9]{128}$/.test(form.get('hash')))throw new FinanceError(503,'PAYU_VERIFY_NOT_CONFIGURED');
 let response;
 try{response=await fetcher(VERIFY_URL,{method:'POST',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:request.body,signal:AbortSignal.timeout(4000)});
 if(!response.ok||!response.body||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||''))throw Error();
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>65536)throw Error();chunks.push(Buffer.from(value))}}
 finally{await reader.cancel().catch(()=>{})}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,total)));
 }catch{throw new FinanceError(503,'PAYU_PROVIDER_UNAVAILABLE')}
}
