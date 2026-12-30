// Offline dry-run only. No database SDK/network. No original records are modified.
import {createHash} from 'node:crypto';
import {balance,commissionPaise} from './ledger.mjs';
const own=(obj,key)=>obj&&Object.hasOwn(obj,key)?obj[key]:undefined;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!['__proto__','prototype','constructor'].includes(x);
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
export function rupeesToPaise(value){
 if(typeof value!=='string'&&typeof value!=='number')throw Error('invalid amount');
 const str=String(value);
 if(!/^\d+(?:\.\d{1,2})?$/.test(str))throw Error('invalid amount');
 const [whole,fraction='']=str.split('.');
 const n=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
 if(n<=0n||n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('invalid amount');
 return Number(n);
}
const operation=(kind,partner,legacyId)=>'migration_'+createHash('sha256').update(JSON.stringify([kind,partner,legacyId])).digest('hex');
export function reconcile({legacy,identityMap,paymentEvidence,payoutEvidence,confirmedPending}){
 if(!object(legacy)||!object(legacy.partners)||!object(identityMap)||!object(paymentEvidence)||!object(payoutEvidence)||!object(confirmedPending))throw Error('invalid offline migration input');
 const issues=[],issuesAt=(code,partnerId,recordId)=>issues.push({code,partnerId,recordId});
 const state={schemaVersion:1,enabled:false,members:{},ledgers:{},paymentEvidence:{},settlementEvidence:{},paymentClaims:{},settlementClaims:{}};
 const usedUid=new Set(),usedPay=new Set(),usedRef=new Set();
 const counts={partners:0,deals:0,payouts:0,verifiedCredits:0,verifiedDebits:0,reservations:0};
 for(const [partner,record] of Object.entries(legacy.partners)){
  if(!id(partner)||!object(record)){issuesAt('INVALID_PARTNER',null,null);continue}
  counts.partners++;
  const uid=own(identityMap,partner);
  if(!id(uid)||usedUid.has(uid)){issuesAt('IDENTITY_NOT_UNIQUE',partner,null);continue}
  usedUid.add(uid);state.members[uid]={active:false,partnerId:partner};
  const ledger={partnerId:partner,entries:{},payouts:{},operations:{}};state.ledgers[partner]=ledger;
  for(const [dealId,deal] of Object.entries(own(legacy.deals,partner)||{})){
   counts.deals++;
   if(!id(dealId)||!object(deal)||deal.partnerCode!==partner){issuesAt('INVALID_DEAL',partner,dealId);continue}
   const evidence=own(own(paymentEvidence,partner),dealId);
   // An uncollected deal is not a credit. Explicit classification is mandatory.
   if(evidence?.status==='not_collected')continue;
   if(!object(evidence)||evidence.status!=='verified'||evidence.currency!=='INR'||evidence.partnerId!==partner||!id(evidence.paymentId)||!Number.isSafeInteger(evidence.amountPaise)||evidence.amountPaise<=0||!Number.isInteger(evidence.commissionBps)||evidence.commissionBps<=0||evidence.commissionBps>10000){issuesAt('PAYMENT_EVIDENCE_MISSING',partner,dealId);continue}
   if(usedPay.has(evidence.paymentId)){issuesAt('DUPLICATE_PAYMENT_ID',partner,dealId);continue}
   const amount=commissionPaise(evidence.amountPaise,evidence.commissionBps);
   try{if(rupeesToPaise(deal.commission)!==amount){issuesAt('COMMISSION_MISMATCH',partner,dealId);continue}}catch{issuesAt('COMMISSION_MISMATCH',partner,dealId);continue}
   usedPay.add(evidence.paymentId);
   const op=operation('credit',partner,dealId);
   ledger.entries['credit_'+evidence.paymentId]={type:'credit',amount,source:evidence.paymentId,legacyDealId:dealId};
   state.paymentClaims[evidence.paymentId]={partnerId:partner,operationId:op};counts.verifiedCredits++;
  }
  for(const [payoutId,payout] of Object.entries(own(legacy.payouts,partner)||{})){
   counts.payouts++;
   if(!id(payoutId)||!object(payout)){issuesAt('INVALID_PAYOUT',partner,payoutId);continue}
   let amount;try{amount=rupeesToPaise(payout.amount)}catch{issuesAt('INVALID_PAYOUT_AMOUNT',partner,payoutId);continue}
   if(payout.status==='paid'){
    const e=own(own(payoutEvidence,partner),payoutId);
    if(!object(e)||e.status!=='verified'||e.currency!=='INR'||e.partnerId!==partner||e.payoutId!==payoutId||e.amountPaise!==amount||!id(e.reference)){issuesAt('SETTLEMENT_EVIDENCE_MISSING',partner,payoutId);continue}
    const reference=e.reference.toUpperCase();
    if(typeof payout.utr!=='string'||payout.utr.trim().toUpperCase()!==reference){issuesAt('SETTLEMENT_REFERENCE_MISMATCH',partner,payoutId);continue}
    if(usedRef.has(reference)){issuesAt('DUPLICATE_SETTLEMENT_REFERENCE',partner,payoutId);continue}
    usedRef.add(reference);
    ledger.payouts[payoutId]={amount,status:'settled',reference};ledger.entries['debit_'+payoutId]={type:'debit',amount,source:payoutId};
    state.settlementClaims[reference]={partnerId:partner,operationId:operation('settle',partner,payoutId)};counts.verifiedDebits++;
   }else if(payout.status==='pending'){
    const confirmation=own(own(confirmedPending,partner),payoutId);
    if(confirmation?.confirmed!==true||confirmation.amountPaise!==amount){issuesAt('PENDING_PAYOUT_NOT_RECONCILED',partner,payoutId);continue}
    ledger.payouts[payoutId]={amount,status:'reserved'};counts.reservations++;
   }else if(payout.status==='rejected'){
    ledger.payouts[payoutId]={amount,status:'rejected'};
   }else issuesAt('UNKNOWN_PAYOUT_STATUS',partner,payoutId);
  }
  if((record.referralBonus||0)!==0||record.referralBonusPaid===true)issuesAt('REFERRAL_RECONCILIATION_REQUIRED',partner,null);
  try{if(balance(ledger).available<0)issuesAt('NEGATIVE_OPENING_BALANCE',partner,null)}catch{issuesAt('INVALID_OPENING_BALANCE',partner,null)}
 }
 for(const collection of ['deals','payouts'])for(const partner of Object.keys(legacy[collection]||{}))if(!Object.hasOwn(legacy.partners,partner))issuesAt('ORPHAN_'+collection.toUpperCase(),partner,null);
 // Return no importable state on mismatch; even clean output is disabled and all memberships inactive.
 return {readyForReview:issues.length===0,counts,issues,state:issues.length?null:state};
}
