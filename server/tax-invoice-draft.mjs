// Domestic, ordinary taxable service draft only. Does not issue an invoice,
// reserve a statutory number, infer tax jurisdiction or submit to the IRP.
import {FinanceError} from './finance.mjs';
import {commercialDigest} from './quote-commercial.mjs';
const fail=(code='INVOICE_REVIEW_REQUIRED')=>{throw new FinanceError(409,code)};
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
const text=(s,max)=>typeof s==='string'&&s.trim().length>0&&s.length<=max&&!/[\p{Cc}\p{Cf}]/u.test(s);
const paise=n=>Number.isSafeInteger(n)&&n>=0;
const stateCode=s=>typeof s==='string'&&/^\d{2}$/.test(s)&&s!=='00';
const gstin=s=>typeof s==='string'&&/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(s);
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const money=n=>{if(!paise(n))fail('INVOICE_TOTAL_MISMATCH');const x=BigInt(n);return 'INR '+x/100n+'.'+String(x%100n).padStart(2,'0')};
const tax=(base,bps)=>(BigInt(base)*BigInt(bps)+5000n)/10000n;
const sum=(xs)=>xs.reduce((n,x)=>n+BigInt(x),0n);
export function taxInvoiceDraft(state,actor,q,now){
 const r=own(state.invoiceReviews,q.id),s=q.commercialSnapshot;
 if(!r||r.status!=='approved'||r.approvedBy!==actor.uid||r.quoteId!==q.id||r.quoteRevision!==q.revision||r.quoteDigest!==q.commercialSnapshotDigest||r.customerId!==q.customerId||r.supplyType!=='domestic_taxable_service'||r.reverseCharge!==false||!text(r.reviewReference,128)||!Number.isSafeInteger(r.reviewedAt)||r.reviewedAt<=0||r.reviewedAt>now||!date(r.supplyDate)||!date(r.proposedIssueDate)||r.proposedIssueDate<r.supplyDate||!['required','not_required'].includes(r.irnApplicability)||!['CGST_SGST','CGST_UTGST','IGST'].includes(r.taxMode))fail();
 const a=r.supplier,b=r.recipient,pos=r.placeOfSupply;
 if(!a||!b||!pos||!text(a.legalName,160)||!text(a.address,300)||!gstin(a.gstin)||!stateCode(a.stateCode)||a.gstin.slice(0,2)!==a.stateCode||!text(a.registrationEvidence,128)||!text(b.legalName,160)||!text(b.address,300)||!stateCode(b.stateCode)||!(b.gstin===null||gstin(b.gstin)&&b.gstin.slice(0,2)===b.stateCode)||!stateCode(pos.code)||!text(pos.name,80))fail();
 if((a.stateCode===pos.code)===(r.taxMode==='IGST'))fail('INVOICE_TAX_JURISDICTION_MISMATCH');
 if(!Array.isArray(r.lines)||r.lines.length!==s.lines.length)fail();
 const rows=[];
 for(let i=0;i<s.lines.length;i++){
  const src=s.lines[i],line=r.lines[i];
  if(!line||line.index!==i||typeof line.sac!=='string'||!/^\d{4,6}$/.test(line.sac)||!paise(line.discountPaise)||line.discountPaise>src.lineAmountPaise||!Number.isInteger(line.rateBps)||line.rateBps<1||line.rateBps>10000||!paise(line.cgstPaise)||!paise(line.sgstPaise)||!paise(line.utgstPaise)||!paise(line.igstPaise))fail();
  const taxable=src.lineAmountPaise-line.discountPaise,expected=tax(taxable,line.rateBps);
  if(r.taxMode==='IGST'){
   if(line.cgstPaise||line.sgstPaise||line.utgstPaise||BigInt(line.igstPaise)!==expected)fail('INVOICE_TAX_MISMATCH');
  }else{
   if(line.rateBps%2!==0||line.igstPaise||r.taxMode==='CGST_SGST'&&line.utgstPaise||r.taxMode==='CGST_UTGST'&&line.sgstPaise)fail('INVOICE_TAX_MISMATCH');
   const other=r.taxMode==='CGST_SGST'?line.sgstPaise:line.utgstPaise;
   if(BigInt(line.cgstPaise)!==tax(taxable,line.rateBps/2)||BigInt(other)!==tax(taxable,line.rateBps/2))fail('INVOICE_TAX_MISMATCH');
  }
  rows.push({...line,taxable,name:src.name,quantity:src.quantity,gross:src.lineAmountPaise});
 }
 const totals=Object.fromEntries(['discountPaise','taxable','cgstPaise','sgstPaise','utgstPaise','igstPaise'].map(k=>[k,sum(rows.map(x=>x[k]))]));
 const totalTax=totals.cgstPaise+totals.sgstPaise+totals.utgstPaise+totals.igstPaise;
 if(totals.discountPaise!==BigInt(s.discountPaise)||totals.taxable!==BigInt(s.baseAmountPaise)||totalTax!==BigInt(s.taxPaise)||totals.taxable+totalTax!==BigInt(s.totalAmountPaise))fail('INVOICE_TOTAL_MISMATCH');
 const title='Reviewed GST invoice preparation draft';
 const content=['DIGIRISE | '+title,'DRAFT — NOT ISSUED. Not a valid tax invoice or proof of payment.','Invoice number: UNALLOCATED','Proposed issue date: '+r.proposedIssueDate,'Supply date: '+r.supplyDate,'Quote: '+q.id+' / revision '+q.revision,'Supplier: '+a.legalName,'Supplier address: '+a.address,'Supplier GSTIN (reviewed input): '+a.gstin,'Recipient: '+b.legalName,'Recipient address: '+b.address,'Recipient GSTIN: '+(b.gstin||'Unregistered per reviewed input'),'Place of supply: '+pos.name+' ('+pos.code+')','Tax regime: '+r.taxMode,'Reverse charge: No (reviewed input)','IRN applicability: '+r.irnApplicability+' — no IRN generated','',...rows.map(x=>x.name+' | SAC '+x.sac+' | Qty '+x.quantity+' | Gross '+money(x.gross)+' | Discount '+money(x.discountPaise)+' | Taxable '+money(x.taxable)+' | Rate '+(x.rateBps/100).toFixed(2)+'% | CGST '+money(x.cgstPaise)+' | SGST '+money(x.sgstPaise)+' | UTGST '+money(x.utgstPaise)+' | IGST '+money(x.igstPaise)),'','Taxable value: '+money(s.baseAmountPaise),'CGST: '+money(Number(totals.cgstPaise)),'SGST: '+money(Number(totals.sgstPaise)),'UTGST: '+money(Number(totals.utgstPaise)),'IGST: '+money(Number(totals.igstPaise)),'Total tax: '+money(s.taxPaise),'Total payable: '+money(s.totalAmountPaise),'','Review reference: '+r.reviewReference,'Signature, statutory numbering, legal issuance timing and applicable IRP/QR requirements must be completed outside this draft. No statutory issuance is authorized.'].join('\n');
 if(Buffer.byteLength(content)>24000)fail('DOCUMENT_TOO_LARGE');
 return {kind:'tax_invoice_draft',quoteId:q.id,revision:q.revision,title,content,digest:commercialDigest({kind:'tax_invoice_draft',quoteId:q.id,revision:q.revision,content})};
}
