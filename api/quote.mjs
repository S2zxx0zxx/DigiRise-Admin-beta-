import {quoteHandler} from '../server/quote-http.mjs';
import {writePrivateDraft} from '../server/docs-draft.mjs';
export default quoteHandler({getProvider:async()=>{
 const {checkoutProvider}=await import('../server/firebase-checkout.mjs');return checkoutProvider();
},writeDraft:(fileId,draft)=>writePrivateDraft({fileId,draft,credential:process.env.DR_OS_V3_DOCS_ACCESS_TOKEN,folderId:process.env.DR_OS_V3_DOCS_DRAFT_FOLDER_ID,allowedPermissionIds:(process.env.DR_OS_V3_DOCS_ALLOWED_PERMISSION_IDS||'').split(',').filter(Boolean)})});
