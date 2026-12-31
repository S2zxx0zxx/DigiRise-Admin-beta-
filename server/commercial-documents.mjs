// Canonical, non-issuance document drafts. No inferred GST, legal identity or payment.
import {FinanceError} from './finance.mjs';
import {quoteReady} from './quote-approval.mjs';
import {requireFounder,checkoutAttempt} from './checkout-intent.mjs';
import {validCommercialSnapshot,commercialDigest} from './quote-commercial.mjs';
import {taxInvoiceDraft} from './tax-invoice-draft.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
const fileId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{10,200}$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const money=n=>{if(!Number.isSafeInteger(n)||n<0)fail(409,'DOCUMENT_SOURCE_INVALID');const x=BigInt(n);return 'INR '+x/100n+'.'+String(x%100n).padStart(2,'0')};
export function parseDraftCommand(b){
 const exportDoc=b?.action==='writeDocumentDraft';
 if(!['previewDocumentDraft','writeDocumentDraft'].includes(b?.action)||!exact(b,['action','quoteId','revision','kind',...(exportDoc?['fileId','expectedDigest','confirmed']:[])])||!id(b.quoteId)||!Number.isSafeInteger(b.revision)||b.revision<1||!['proposal','receipt','tax_invoice_draft'].includes(b.kind))fail(400,'INVALID_DOCUMENT_DRAFT');
 if(exportDoc&&(!fileId(b.fileId)||!/^[a-f0-9]{64}$/.test(b.expectedDigest||'')||b.confirmed!==true))fail(400,'INVALID_DOCUMENT_DRAFT');
 return b;
}
export function commercialDocumentDraft(state,actor,input,now){
 quoteReady(state);requireFounder(actor);const b=parseDraftCommand(input),q=own(state.checkoutQuotes,b.quoteId);
 if(!q||q.id!==b.quoteId||q.revision!==b.revision||q.approvedBy!==actor.uid||q.status!=='approved'||q.approvalSource!=='founder_catalog_v1'||!validCommercialSnapshot(q))fail(409,'DOCUMENT_SOURCE_INVALID');
 if(b.kind==='tax_invoice_draft')return taxInvoiceDraft(state,actor,q,now);
 const s=q.commercialSnapshot;
 if(b.kind==='proposal'&&q.expiresAt<=now)fail(409,'QUOTE_EXPIRED');
 let payment=null,orderId=null;
 if(b.kind==='receipt'){
  const a=checkoutAttempt(state,q.id);orderId=a?.orderId;
  const o=own(state.checkoutOrders,orderId),claim=own(state.checkoutOrderClaims,orderId),p=own(state.paymentEvidence,claim);
  if(!o||a.status!=='created'||o.provider!=='razorpay_test'||o.quoteId!==q.id||o.quoteRevision!==q.revision||o.commercialSnapshotDigest!==q.commercialSnapshotDigest||o.customerId!==q.customerId||o.amountPaise!==q.amountPaise||o.currency!=='INR'||o.partnerId!==q.partnerId||o.dealId!==q.dealId||!p||p.status!=='verified'||p.paymentId!==claim||p.orderId!==orderId||p.amountPaise!==q.amountPaise||p.currency!=='INR'||p.partnerId!==q.partnerId||p.dealId!==q.dealId||p.chargebackReviewRequired===true||[p.refundReportedPaise,p.refundReconciledPaise,p.amountRefundedPaise,p.refundedPaise,p.amount_refunded].some(n=>n!==undefined&&n!==0))fail(409,'VERIFIED_CAPTURE_REQUIRED');
  payment=p.paymentId;
 }
 const title=b.kind==='proposal'?'Commercial proposal draft':'Payment receipt draft — TEST MODE';
 const rows=['DIGIRISE | '+title,'DRAFT — not issued. Not a tax invoice. Do not use as proof of live payment.',
  'Quote: '+q.id+' / revision '+q.revision,'Customer reference: '+q.customerId,'Enquiry: '+q.leadReference,'Approved UTC: '+new Date(q.approvedAt).toISOString(),
  'Quote expiry UTC: '+new Date(q.expiresAt).toISOString(),'Contract version: '+q.contractVersion,'Catalog version: '+q.catalogVersion,
  '', 'Approved line items',...s.lines.map(x=>x.name+' | '+x.quantity+' × '+money(x.unitPricePaise)+' = '+money(x.lineAmountPaise)),
  'Approved discount: '+money(s.discountPaise),'Subtotal: '+money(s.baseAmountPaise),'Reviewed tax amount: '+money(s.taxPaise),'Total: '+money(s.totalAmountPaise),
  'External costs excluded. Billing: full upfront.','', 'Approved scope',s.scopeText,'','Approved terms',s.termsText,'','Milestones',...q.milestones.map(m=>m.label),
  ...(payment?['','Provider-verified TEST capture','Order: '+orderId,'Payment: '+payment,'Recorded amount: '+money(q.amountPaise),'No live money movement is represented.']:[]),
  '','Owner review required before issuance or sharing. Legal billing identity, invoice numbering and applicable tax fields must be independently approved.'];
 const content=rows.join('\n');
 if(Buffer.byteLength(content)>24000)fail(409,'DOCUMENT_TOO_LARGE');
 return {kind:b.kind,quoteId:q.id,revision:q.revision,title,content,digest:commercialDigest({kind:b.kind,quoteId:q.id,revision:q.revision,content})};
}
