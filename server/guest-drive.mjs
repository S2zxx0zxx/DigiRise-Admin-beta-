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
async function fetchPrivatePdf({credential,fileId,fetcher=fetch}){
 if(typeof credential!=='string'||credential.length<16||credential.length>8192||/[\r\n]/.test(credential)||!/^[A-Za-z0-9_-]{10,200}$/.test(fileId||''))throw failure();
 const base='https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(fileId);
 const request=url=>fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+credential},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
 const fields=new URLSearchParams({fields:'id,mimeType,size,trashed,capabilities(canDownload),permissions(type,role)'});
 let meta;try{meta=JSON.parse((await readBounded(await request(base+'?'+fields),65536)).toString('utf8'))}catch{throw failure()}
 if(meta?.id!==fileId||meta.mimeType!=='application/pdf'||meta.trashed!==false||meta.capabilities?.canDownload!==true||!Number.isSafeInteger(Number(meta.size))||Number(meta.size)<=0||Number(meta.size)>10*1024*1024||!Array.isArray(meta.permissions)||meta.permissions.length<1||meta.permissions.some(p=>!['user','group'].includes(p?.type)))throw failure();
 const res=await request(base+'?alt=media');
 if(!/^application\/pdf(?:\s*;|$)/i.test(res.headers.get('content-type')||''))throw failure();
 const bytes=await readBounded(res,Number(meta.size));
 if(bytes.length!==Number(meta.size)||bytes.subarray(0,5).toString('ascii')!=='%PDF-')throw failure();
 return {bytes,fileId,mimeType:'application/pdf',byteLength:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
}

export async function inspectGuestPdf({credential,fileId,fetcher=fetch}){
 const {bytes,...metadata}=await fetchPrivatePdf({credential,fileId,fetcher});return metadata;
}
export async function readGuestPdf({credential,doc,fetcher=fetch}){
 if(doc?.mimeType!=='application/pdf'||!/^[a-f0-9]{64}$/.test(doc.sha256||'')||!Number.isSafeInteger(doc.byteLength)||doc.byteLength<=0||doc.byteLength>10*1024*1024)throw failure();
 const verified=await fetchPrivatePdf({credential,fileId:doc.fileId,fetcher});
 if(verified.byteLength!==doc.byteLength||verified.sha256!==doc.sha256)throw failure();
 return verified.bytes;
}
