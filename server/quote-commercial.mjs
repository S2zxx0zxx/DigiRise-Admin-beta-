import {createHash} from 'node:crypto';
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
export const commercialDigest=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
export const scopeVersionFor=x=>'scope_'+commercialDigest(x).slice(0,48);
export const termsVersionFor=x=>'terms_'+commercialDigest(x).slice(0,48);
export function validCommercialSnapshot(q){
 // Earlier trusted server-owned records retain their original contract;
 // never silently convert them to a new catalog or rewrite history.
 if(q?.approvalSource===undefined)return q?.commercialSnapshot===undefined&&q?.commercialSnapshotDigest===undefined;
 const s=q.commercialSnapshot;
 if(!s||!Array.isArray(s.lines)||!s.lines.length||!Number.isSafeInteger(s.discountPaise)||s.discountPaise<0||s.selectionDigest!==commercialDigest(s.selection))return false;
 if(s.lines.some(x=>!Number.isSafeInteger(x?.unitPricePaise)||x.unitPricePaise<=0||!Number.isSafeInteger(x.quantity)||x.quantity<=0||!Number.isSafeInteger(x.lineAmountPaise)||BigInt(x.unitPricePaise)*BigInt(x.quantity)!==BigInt(x.lineAmountPaise)))return false;
 if(!Number.isSafeInteger(s.baseAmountPaise)||s.lines.reduce((n,x)=>n+BigInt(x.lineAmountPaise),0n)-BigInt(s.discountPaise)!==BigInt(s.baseAmountPaise))return false;
 return q.approvalSource==='founder_catalog_v1'&&s&&commercialDigest(s)===q.commercialSnapshotDigest&&s.catalogVersion===q.catalogVersion&&s.contractVersion===q.contractVersion&&
  s.scopeVersion===q.scopeVersion&&s.termsVersion===q.termsVersion&&scopeVersionFor({scope:s.scopeText,milestones:q.milestones})===q.scopeVersion&&termsVersionFor({terms:s.termsText,taxTreatmentReference:s.taxTreatmentReference,billingSchedule:s.billingSchedule,externalCostsExcluded:s.externalCostsExcluded})===q.termsVersion&&
  s.currency===q.currency&&s.attribution===q.attribution&&s.commissionBps===q.commissionBps&&s.commissionRefundPolicy===q.commissionRefundPolicy&&
  Number.isSafeInteger(s.baseAmountPaise)&&s.baseAmountPaise>0&&Number.isSafeInteger(s.taxPaise)&&s.taxPaise>=0&&s.baseAmountPaise+s.taxPaise===s.totalAmountPaise&&s.totalAmountPaise===q.amountPaise&&
  s.externalCostsExcluded===true&&s.billingSchedule==='full_upfront'&&s.customerAcceptanceConfirmed===true&&s.taxTreatmentConfirmed===true&&typeof s.acceptanceReference==='string'&&
  s.approvedBy===q.approvedBy&&s.approvedAt===q.approvedAt&&s.expiresAt===q.expiresAt&&s.leadReference===q.leadReference&&s.customerId===q.customerId&&
  (q.attribution==='partner'?s.partnerId===q.partnerId&&s.dealId===q.dealId&&typeof s.commissionPolicyId==='string'&&s.commissionBase==='captured_total':s.partnerId===undefined&&s.dealId===undefined&&s.commissionPolicyId===undefined);
}
