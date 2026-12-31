import {test} from 'node:test';import assert from 'node:assert/strict';
import {writePrivateDraft} from '../server/docs-draft.mjs';
test('private blank Docs writer preserves revision and retries exact content without duplication',async()=>{
 const fileId='fixtureDocument123',folderId='fixtureFolder123',draft={content:'DRAFT\nINR 100.00',digest:'fixtureDigest'};
 let content='\n',writes=0,revision='r1',permissionType='user';
 const fetcher=async(url,opts)=>{
  if(url.includes('/permissions?'))return Response.json({permissions:[{id:'approvedUser',type:permissionType,role:'owner'}]});
  if(url.includes('drive/v3'))return Response.json({id:fileId,mimeType:'application/vnd.google-apps.document',trashed:false,parents:[folderId],capabilities:{canEdit:true}});
  if(url.endsWith(':batchUpdate')){const b=JSON.parse(opts.body);assert.equal(b.writeControl.requiredRevisionId,revision);assert.equal(b.requests[0].insertText.location.tabId,'tab1');content=b.requests[0].insertText.text+'\n';writes++;revision='r2';return Response.json({})}
  return Response.json({documentId:fileId,revisionId:revision,tabs:[{tabProperties:{tabId:'tab1'},documentTab:{body:{content:[{paragraph:{elements:[{textRun:{content}}]}}]}}}]});
 };
 const args={credential:'fixture_not_a_real_token',folderId,allowedPermissionIds:['approvedUser'],fileId,draft,fetcher};
 assert.equal((await writePrivateDraft(args)).status,'draft_written');assert.equal(writes,1);
 await writePrivateDraft(args);assert.equal(writes,1);
 await assert.rejects(writePrivateDraft({...args,draft:{content:'different',digest:'other'}}),e=>e.code==='BLANK_DOCUMENT_REQUIRED');
 permissionType='anyone';await assert.rejects(writePrivateDraft(args),e=>e.code==='PRIVATE_DOCUMENT_REQUIRED');assert.equal(writes,1);
});
