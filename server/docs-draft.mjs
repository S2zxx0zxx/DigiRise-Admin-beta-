// Restricted Google Docs writer: only an explicitly selected blank single-tab
// document in a dedicated owner-approved private folder. No file creation or
// sharing; revision control prevents concurrent overwrite.
import {FinanceError} from './finance.mjs';
const fail=(status=503,code='DOCS_DRAFT_UNAVAILABLE')=>{throw new FinanceError(status,code)};
const valid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{10,200}$/.test(x);
async function json(response,max=524288){
 if(!response?.ok||!response.body)fail();
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)fail();chunks.push(Buffer.from(value))}}finally{await reader.cancel().catch(()=>{})}
 try{return JSON.parse(Buffer.concat(chunks,size).toString('utf8'))}catch{fail()}
}
export async function writePrivateDraft({credential,folderId,allowedPermissionIds,fileId,draft,fetcher=fetch}){
 if(typeof credential!=='string'||credential.length<16||credential.length>8192||/[\r\n]/.test(credential)||!valid(folderId)||!valid(fileId)||!Array.isArray(allowedPermissionIds)||!allowedPermissionIds.length||allowedPermissionIds.length>5||allowedPermissionIds.some(x=>typeof x!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(x))||typeof draft?.content!=='string'||!draft.content||Buffer.byteLength(draft.content)>24000)fail();
 const headers={Authorization:'Bearer '+credential};
 const get=url=>fetcher(url,{headers,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)}).then(r=>json(r));
 const base='https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(fileId);
 const docs='https://docs.googleapis.com/v1/documents/'+encodeURIComponent(fileId);
 async function verifyPrivate(){
  const meta=await get(base+'?'+new URLSearchParams({fields:'id,mimeType,trashed,parents,driveId,capabilities(canEdit)'}));
  if(meta.id!==fileId||meta.mimeType!=='application/vnd.google-apps.document'||meta.trashed!==false||meta.driveId||meta.capabilities?.canEdit!==true||!Array.isArray(meta.parents)||meta.parents.length!==1||meta.parents[0]!==folderId)fail(409,'PRIVATE_DOCUMENT_REQUIRED');
  const permissions=await get(base+'/permissions?'+new URLSearchParams({fields:'nextPageToken,permissions(id,type,role,deleted)',pageSize:'100'}));
  if(permissions.nextPageToken||!Array.isArray(permissions.permissions)||!permissions.permissions.length||permissions.permissions.some(p=>p.deleted===true||p.type!=='user'||!allowedPermissionIds.includes(p.id)||!['owner','writer','reader','commenter'].includes(p.role)))fail(409,'PRIVATE_DOCUMENT_REQUIRED');
 }
 async function read(){
  const d=await get(docs+'?includeTabsContent=true&suggestionsViewMode=SUGGESTIONS_INLINE');
  if(d.documentId!==fileId||typeof d.revisionId!=='string'||!Array.isArray(d.tabs)||d.tabs.length!==1||d.tabs[0].childTabs?.length)fail(409,'SINGLE_TAB_DOCUMENT_REQUIRED');
  const tab=d.tabs[0],dt=tab.documentTab,rows=dt?.body?.content;
  if(typeof tab.tabProperties?.tabId!=='string'||!Array.isArray(rows)||!rows.length)fail(409,'SINGLE_TAB_DOCUMENT_REQUIRED');
  let content='';
  for(const row of rows){if(row.sectionBreak&&Object.keys(row).every(k=>['startIndex','endIndex','sectionBreak'].includes(k)))continue;
   if(!row.paragraph||!Array.isArray(row.paragraph.elements))fail(409,'BLANK_DOCUMENT_REQUIRED');
   for(const el of row.paragraph.elements){if(typeof el.textRun?.content!=='string'||el.suggestedInsertionIds?.length||el.suggestedDeletionIds?.length||el.textRun.suggestedInsertionIds?.length||el.textRun.suggestedDeletionIds?.length)fail(409,'BLANK_DOCUMENT_REQUIRED');content+=el.textRun.content}
  }
  return {revisionId:d.revisionId,tabId:tab.tabProperties.tabId,content};
 }
 await verifyPrivate();const before=await read(),expected=draft.content+'\n';
 if(before.content===expected)return {status:'draft_written',digest:draft.digest};
 if(before.content!=='\n')fail(409,'BLANK_DOCUMENT_REQUIRED');
 const res=await fetcher(docs+':batchUpdate',{method:'POST',headers:{...headers,'Content-Type':'application/json'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000),body:JSON.stringify({writeControl:{requiredRevisionId:before.revisionId},requests:[{insertText:{location:{index:1,tabId:before.tabId},text:draft.content}}]})});
 await json(res);await verifyPrivate();
 if((await read()).content!==expected)fail(409,'DOCUMENT_READBACK_MISMATCH');
 return {status:'draft_written',digest:draft.digest};
}
