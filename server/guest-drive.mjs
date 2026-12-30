// Dedicated staging-only Drive credential, never Firebase service credentials.
// https://developers.google.com/workspace/drive/api/guides/manage-downloads
import {createHash} from 'node:crypto';
import {FinanceError} from './finance.mjs';
const failure=()=>new FinanceError(503,'DOCUMENT_UNAVAILABLE');
async function readBounded(res,max){
 if(!res?.ok||!res.body)throw failure();
 const reader=res.body.getReader(),chunks=[];let size=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>max)throw failure();chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{})}
 return Buffer.concat(chunks,size);
}
export async function readGuestPdf({credential,doc,fetcher=fetch}){
 if(typeof credential!=='string'||credential.length<16||credential.length>8192||/[\r\n]/.test(credential)||!/^[A-Za-z0-9_-]{10,200}$/.test(doc?.fileId||'')||
  doc.mimeType!=='application/pdf'||!/^[a-f0-9]{64}$/.test(doc.sha256||'')||!Number.isSafeInteger(doc.byteLength)||doc.byteLength<=0||doc.byteLength>10*1024*1024)throw failure();
 const base='https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(doc.fileId);
 const request=url=>fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+credential},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
 const fields=new URLSearchParams({fields:'id,mimeType,size,trashed,capabilities(canDownload),permissions(type,role)'});
 let meta;try{meta=JSON.parse((await readBounded(await request(base+'?'+fields),65536)).toString('utf8'))}catch{throw failure()}
 if(meta?.id!==doc.fileId||meta.mimeType!=='application/pdf'||meta.trashed!==false||meta.capabilities?.canDownload!==true||Number(meta.size)!==doc.byteLength||!Array.isArray(meta.permissions)||meta.permissions.length<1||meta.permissions.some(p=>!['user','group'].includes(p?.type)))throw failure();
 const res=await request(base+'?alt=media');
 if(!/^application\/pdf(?:\s*;|$)/i.test(res.headers.get('content-type')||''))throw failure();
 const bytes=await readBounded(res,doc.byteLength);
 if(bytes.length!==doc.byteLength||bytes.subarray(0,5).toString('ascii')!=='%PDF-'||createHash('sha256').update(bytes).digest('hex')!==doc.sha256)throw failure();
 return bytes;
}
