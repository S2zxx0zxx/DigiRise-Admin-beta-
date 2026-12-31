// DR-OS-V3: pure, fail-closed command boundary. No Firebase access or client trust.
import {balance, commissionPaise, transition} from './ledger.mjs';

export class FinanceError extends Error {
  constructor(status, code) { super(code); this.status=status; this.code=code; }
}
const fail=(status,code)=>{throw new FinanceError(status,code)};
const own=(obj,key)=>obj && Object.hasOwn(obj,key) ? obj[key] : undefined;
const record=x=>x!==null && typeof x==='object' && !Array.isArray(x);
const validId=x=>typeof x==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(x) && !['__proto__','constructor','prototype'].includes(x);
const id=x=>validId(x)?x:fail(400,'INVALID_ID');
const positive=x=>Number.isSafeInteger(x)&&x>0?x:fail(400,'INVALID_AMOUNT');
const types={
  credit:['type','id','partnerId','evidenceId'],
  creditBonus:['type','id','partnerId','evidenceId'],
  reconcileRefunds:['type','id','partnerId','evidenceId'],
  reserve:['type','id','partnerId','payoutId','amount'],
  settle:['type','id','partnerId','payoutId','evidenceId'],
  reject:['type','id','partnerId','payoutId']
};
export function parseCommand(input) {
  if(!record(input)||!Object.hasOwn(types,input.type))fail(400,'INVALID_COMMAND');
  const keys=types[input.type];
  if(Object.keys(input).length!==keys.length||keys.some(k=>!Object.hasOwn(input,k)))fail(400,'INVALID_COMMAND');
  const command={type:input.type,id:id(input.id),partnerId:id(input.partnerId)};
  if(keys.includes('payoutId'))command.payoutId=id(input.payoutId);
  if(keys.includes('evidenceId'))command.evidenceId=id(input.evidenceId);
  if(keys.includes('amount'))command.amount=positive(input.amount);
  return command;
}
export function principal(token,founderUid,now=Date.now()) {
  if(!record(token)||!validId(token.uid)||token.email_verified!==true||!record(token.firebase)||!token.firebase.sign_in_provider||token.firebase.sign_in_provider==='anonymous')fail(401,'AUTH_REQUIRED');
  if(token.role==='founder'&&token.uid===founderUid&&validId(founderUid)){
    if(!token.firebase.sign_in_second_factor)fail(403,'MFA_REQUIRED');
    return {uid:token.uid,role:'founder',recent:Number.isFinite(token.auth_time)&&now/1000-token.auth_time>=-30&&now/1000-token.auth_time<=300};
  }
  if(token.role==='partner'&&token.uid!==founderUid)return {uid:token.uid,role:'partner'};
  fail(403,'ROLE_FORBIDDEN');
}
function authorize(state,actor,partnerId,writeType) {
  if(!record(state)||state.schemaVersion!==1||state.enabled!==true)fail(503,'FINANCE_NOT_READY');
  if(!record(actor)||!validId(actor.uid))fail(401,'AUTH_REQUIRED');
  if(actor.role==='partner'){
    const membership=own(state.members,actor.uid);
    if(!record(membership)||membership.active!==true||membership.partnerId!==partnerId||Object.values(state.members||{}).filter(m=>m.active===true&&m.partnerId===partnerId).length!==1)fail(403,'PARTNER_FORBIDDEN');
    if(writeType&&writeType!=='reserve')fail(403,'OPERATION_FORBIDDEN');
    return {...actor,partnerId};
  }
  if(actor.role!=='founder')fail(403,'ROLE_FORBIDDEN');
  if(writeType&&actor.recent!==true)fail(403,'RECENT_AUTH_REQUIRED');
  return actor;
}
function getLedger(state,partnerId){
  const ledger=own(state.ledgers,partnerId);
  if(!record(ledger)||ledger.partnerId!==partnerId)fail(404,'LEDGER_NOT_FOUND');
  return ledger;
}
// Project credits, paid payouts, and reversal exposure separately. A verified
// accounting deficit is not a payout and must not be shown as spendable money.
export function financeTotals(ledger){
  const totals=balance(ledger);
  const reversals=Object.values(ledger.entries||{}).filter(e=>e.type==='reversal').reduce((sum,e)=>sum+e.amount,0);
  if(!Number.isSafeInteger(reversals)||reversals>totals.debits)fail(503,'RECONCILIATION_REQUIRED');
  if(totals.available<0&&!reversals)fail(503,'RECONCILIATION_REQUIRED');
  const recoveryShortfall=Math.max(0,-totals.available-totals.reserved);
  const reservationShortfall=Math.max(0,-totals.available)-recoveryShortfall;
  return reversals?{...totals,debits:totals.debits-reversals,reversed:reversals,available:Math.max(0,totals.available),recoveryShortfall,reservationShortfall}:totals;
}
export function reviewRequired(state,partnerId){
  return own(state.financeHolds,partnerId)?.active===true||Object.values(state.paymentEvidence||{}).some(e=>e.partnerId===partnerId&&e.status==='disputed');
}
export function viewFinance(state,actor,partnerId) {
  id(partnerId);
  authorize(state,actor,partnerId);
  const ledger=getLedger(state,partnerId);
  return {partnerId, currency:'INR', unit:'paise', ...financeTotals(ledger), ...(reviewRequired(state,partnerId)?{reviewRequired:true}:{})};
}
function claim(index,key,command){
  const existing=own(index,key);
  if(existing&&(existing.partnerId!==command.partnerId||existing.operationId!==command.id))fail(409,'EVIDENCE_ALREADY_USED');
}
// A reservation cannot be released while a payment record might represent
// money already transferred. Only independently verified matching evidence
// can settle; ambiguous/multiple records stay on hold for reconciliation.
export function payoutReview(state,partnerId,payoutId,payout){
 const candidates=Object.entries(state.settlementEvidence||{}).filter(([,e])=>e?.partnerId===partnerId&&e.payoutId===payoutId&&!['failed','rejected'].includes(e.status));
 const matching=candidates.filter(([key,e])=>validId(key)&&e.status==='verified'&&e.currency==='INR'&&e.amountPaise===payout.amount&&validId(payout.destinationId)&&e.destinationId===payout.destinationId&&validId(e.reference)&&!own(state.settlementClaims,e.reference.toUpperCase()));
 const reserved=payout.status==='reserved';
 return {canReject:reserved&&candidates.length===0,canSettle:reserved&&candidates.length===1&&matching.length===1&&!reviewRequired(state,partnerId),evidenceId:reserved&&candidates.length===1&&matching.length===1?matching[0][0]:null,reviewStatus:!reserved?'closed':candidates.length===0?'awaiting_evidence':candidates.length===1&&matching.length===1?'verified_evidence':'reconciliation_required'};
}
export function executeFinance(state,actor,input) {
  const c=parseCommand(input);
  const authorized=authorize(state,actor,c.partnerId,c.type);
  const current=getLedger(state,c.partnerId);
  if(Buffer.byteLength(JSON.stringify(state))>2_000_000)fail(503,'FINANCE_CAPACITY_REACHED');
  const next=structuredClone(state);
  next.paymentClaims??={};next.settlementClaims??={};next.bonusClaims??={};
  // Return stored result only for the exact same, authenticated operation.
  const prior=own(current.operations,c.id);
  const requestFingerprint=JSON.stringify(c);
  if(prior){
    if(prior.actor!==actor.uid||prior.requestFingerprint!==requestFingerprint)fail(409,'IDEMPOTENCY_CONFLICT');
    return state;
  }
  // Idempotent retries of previously accepted operations are not blocked by a
  // later provider hold; new writes must respect every outstanding payment.
  if(!['reject','reconcileRefunds'].includes(c.type)&&reviewRequired(state,c.partnerId))fail(409,'REVERSAL_REVIEW_REQUIRED');
  let command={type:c.type,id:c.id,partnerId:c.partnerId};
  if(c.type==='reserve'){
    const destination=own(state.payoutDestinations,c.partnerId);
    if(!record(destination)||destination.status!=='verified'||destination.partnerId!==c.partnerId||!validId(destination.destinationId))fail(409,'PAYOUT_DESTINATION_NOT_VERIFIED');
    command={...command,payoutId:c.payoutId,amount:c.amount};
  }else if(c.type==='reject'){
    const payout=own(current.payouts,c.payoutId);
    if(payout?.status==='reserved'&&!payoutReview(state,c.partnerId,c.payoutId,payout).canReject)fail(409,'SETTLEMENT_RECONCILIATION_REQUIRED');
    command={...command,payoutId:c.payoutId};
  }else if(c.type==='credit'){
    const evidence=own(state.paymentEvidence,c.evidenceId);
    // Evidence is produced only by a trusted payment reconciliation pipeline, never this API.
    if(!record(evidence)||evidence.status!=='verified'||evidence.currency!=='INR'||evidence.partnerId!==c.partnerId||!validId(evidence.paymentId)||!Number.isSafeInteger(evidence.amountPaise)||evidence.amountPaise<=0||!Number.isInteger(evidence.commissionBps)||evidence.commissionBps<=0||evidence.commissionBps>10000)fail(409,'PAYMENT_NOT_VERIFIED');
    claim(next.paymentClaims,evidence.paymentId,c);
    const net=evidence.refundReconciledPaise??0;
    if(!Number.isSafeInteger(net)||net<0||net>=evidence.amountPaise||net>0&&evidence.commissionRefundPolicy!=='proportional_net_v1'||evidence.chargebackReviewRequired===true)fail(409,'REFUND_POLICY_NOT_VERIFIED');
    const amount=commissionPaise(evidence.amountPaise-net,evidence.commissionBps);
    if(amount<=0)fail(409,'ZERO_COMMISSION');
    command={...command,verifiedPaymentId:evidence.paymentId,amount};
    next.paymentClaims[evidence.paymentId]={partnerId:c.partnerId,operationId:c.id};
  }else if(c.type==='reconcileRefunds'){
    const e=own(state.paymentEvidence,c.evidenceId);
    if(!record(e)||e.status!=='disputed'||e.currency!=='INR'||e.partnerId!==c.partnerId||e.paymentId!==c.evidenceId||!validId(e.paymentId)||
       !Number.isSafeInteger(e.amountPaise)||e.amountPaise<=0||!Number.isInteger(e.commissionBps)||e.commissionBps<=0||e.commissionBps>10000||
       e.commissionRefundPolicy!=='proportional_net_v1'||e.chargebackReviewRequired===true)fail(409,'REFUND_POLICY_NOT_VERIFIED');
    const refunds=Object.values(state.refundEvidence||{}).filter(r=>r.paymentId===e.paymentId);
    if(!refunds.length||refunds.some(r=>r.partnerId!==c.partnerId||r.currency!=='INR'||!['processed','failed'].includes(r.status)||!Number.isSafeInteger(r.amountPaise)||r.amountPaise<=0))fail(409,'REFUND_NOT_VERIFIED');
    const refunded=refunds.filter(r=>r.status==='processed').reduce((sum,r)=>sum+r.amountPaise,0);
    if(!Number.isSafeInteger(refunded)||refunded>e.amountPaise||refunded!==(e.refundReportedPaise??0)||refunded<(e.refundReconciledPaise??0))fail(409,'REFUND_RECONCILIATION_REQUIRED');
    const previousCredit=own(current.entries,'credit_'+e.paymentId);
    const previousClaim=own(state.paymentClaims,e.paymentId);
    if(Boolean(previousCredit)!==Boolean(previousClaim)||previousClaim&&previousClaim.partnerId!==c.partnerId||previousCredit&&(previousCredit.type!=='credit'||previousCredit.source!==e.paymentId||previousCredit.reward===true))fail(409,'PAYMENT_CONFLICT');
    const earned=e.amountPaise===refunded?0:commissionPaise(e.amountPaise-refunded,e.commissionBps);
    const reversed=Object.values(current.entries||{}).filter(x=>x.type==='reversal'&&x.source===e.paymentId).reduce((sum,x)=>sum+x.amount,0);
    const priorNet=(previousCredit?.amount??0)-reversed;
    const delta=previousCredit?priorNet-earned:0;
    if(!Number.isSafeInteger(delta)||delta<0||priorNet<0)fail(409,'REFUND_RECONCILIATION_REQUIRED');
    // Only a trusted snapshotted contract permits a proportional commission
    // reversal; founder approval records an accounting correction, not a wire.
    const updated=next.paymentEvidence[c.evidenceId];
    updated.refundReconciledPaise=refunded;
    updated.status=refunded===e.amountPaise?'refunded':'verified';
    const hold=own(next.financeHolds,c.partnerId);
    if(hold?.active===true&&hold.reason==='PROVIDER_REVERSAL_REVIEW'&&!Object.values(next.paymentEvidence).some(x=>x.partnerId===c.partnerId&&x.status==='disputed'))hold.active=false;
    if(delta>0)command={...command,type:'reverse',verifiedPaymentId:e.paymentId,amount:delta};
    else {
      const ledger=structuredClone(current);ledger.operations??={};
      ledger.operations[c.id]={actor:actor.uid,fingerprint:JSON.stringify(command),requestFingerprint};
      next.ledgers[c.partnerId]=ledger;
      if(Buffer.byteLength(JSON.stringify(next))>2_000_000)fail(503,'FINANCE_CAPACITY_REACHED');
      return next;
    }
  }else if(c.type==='creditBonus'){
    const evidence=own(state.bonusEvidence,c.evidenceId);
    if(!record(evidence)||evidence.status!=='verified'||evidence.currency!=='INR'||evidence.partnerId!==c.partnerId||!validId(evidence.bonusId)||evidence.bonusId.length>120||!Number.isSafeInteger(evidence.amountPaise)||evidence.amountPaise<=0||!['tier','referral','milestone'].includes(evidence.kind))fail(409,'BONUS_NOT_VERIFIED');
    claim(next.bonusClaims,evidence.bonusId,c);
    command={...command,type:'credit',verifiedPaymentId:'reward_'+evidence.bonusId,amount:evidence.amountPaise};
    next.bonusClaims[evidence.bonusId]={partnerId:c.partnerId,operationId:c.id};
  }else if(c.type==='settle'){
    const evidence=own(state.settlementEvidence,c.evidenceId);
    const payout=own(current.payouts,c.payoutId);
    if(!record(evidence)||evidence.status!=='verified'||evidence.currency!=='INR'||evidence.partnerId!==c.partnerId||evidence.payoutId!==c.payoutId||!record(payout)||evidence.amountPaise!==payout.amount||!validId(evidence.reference)||!validId(payout.destinationId)||evidence.destinationId!==payout.destinationId)fail(409,'SETTLEMENT_NOT_VERIFIED');
    if(Object.entries(state.settlementEvidence||{}).filter(([,e])=>e?.partnerId===c.partnerId&&e.payoutId===c.payoutId&&!['failed','rejected'].includes(e.status)).length!==1)fail(409,'SETTLEMENT_RECONCILIATION_REQUIRED');
    // Canonical upper-case reference prevents case-based duplication across partners.
    const reference=evidence.reference.toUpperCase();
    claim(next.settlementClaims,reference,c);
    command={...command,payoutId:c.payoutId,reference};
    next.settlementClaims[reference]={partnerId:c.partnerId,operationId:c.id};
  }
  try{
    const ledger=transition(current,command,authorized);
    ledger.operations[c.id].requestFingerprint=requestFingerprint;
    if(c.type==='creditBonus')ledger.entries['credit_'+command.verifiedPaymentId].reward=true;
    if(c.type==='reserve')ledger.payouts[c.payoutId].destinationId=state.payoutDestinations[c.partnerId].destinationId;
    next.ledgers[c.partnerId]=ledger;
  }catch(error){
    if(error instanceof FinanceError)throw error;
    fail(409,'LEDGER_CONFLICT');
  }
  if(Buffer.byteLength(JSON.stringify(next))>2_000_000)fail(503,'FINANCE_CAPACITY_REACHED');
  return next;
}
