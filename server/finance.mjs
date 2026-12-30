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
    if(!record(membership)||membership.active!==true||membership.partnerId!==partnerId)fail(403,'PARTNER_FORBIDDEN');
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
export function viewFinance(state,actor,partnerId) {
  id(partnerId);
  authorize(state,actor,partnerId);
  const ledger=getLedger(state,partnerId);
  const totals=balance(ledger);
  if(totals.available<0)fail(503,'RECONCILIATION_REQUIRED');
  return {partnerId, currency:'INR', unit:'paise', ...totals};
}
function claim(index,key,command){
  const existing=own(index,key);
  if(existing&&(existing.partnerId!==command.partnerId||existing.operationId!==command.id))fail(409,'EVIDENCE_ALREADY_USED');
}
export function executeFinance(state,actor,input) {
  const c=parseCommand(input);
  const authorized=authorize(state,actor,c.partnerId,c.type);
  const current=getLedger(state,c.partnerId);
  if(c.type!=='reject'&&own(state.financeHolds,c.partnerId)?.active===true)fail(409,'REVERSAL_REVIEW_REQUIRED');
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
  let command={type:c.type,id:c.id,partnerId:c.partnerId};
  if(c.type==='reserve'){
    const destination=own(state.payoutDestinations,c.partnerId);
    if(!record(destination)||destination.status!=='verified'||destination.partnerId!==c.partnerId||!validId(destination.destinationId))fail(409,'PAYOUT_DESTINATION_NOT_VERIFIED');
    command={...command,payoutId:c.payoutId,amount:c.amount};
  }else if(c.type==='reject'){
    command={...command,payoutId:c.payoutId};
  }else if(c.type==='credit'){
    const evidence=own(state.paymentEvidence,c.evidenceId);
    // Evidence is produced only by a trusted payment reconciliation pipeline, never this API.
    if(!record(evidence)||evidence.status!=='verified'||evidence.currency!=='INR'||evidence.partnerId!==c.partnerId||!validId(evidence.paymentId)||!Number.isSafeInteger(evidence.amountPaise)||evidence.amountPaise<=0||!Number.isInteger(evidence.commissionBps)||evidence.commissionBps<=0||evidence.commissionBps>10000)fail(409,'PAYMENT_NOT_VERIFIED');
    claim(next.paymentClaims,evidence.paymentId,c);
    const amount=commissionPaise(evidence.amountPaise,evidence.commissionBps);
    if(amount<=0)fail(409,'ZERO_COMMISSION');
    command={...command,verifiedPaymentId:evidence.paymentId,amount};
    next.paymentClaims[evidence.paymentId]={partnerId:c.partnerId,operationId:c.id};
  }else if(c.type==='creditBonus'){
    const evidence=own(state.bonusEvidence,c.evidenceId);
    if(!record(evidence)||evidence.status!=='verified'||evidence.currency!=='INR'||evidence.partnerId!==c.partnerId||!validId(evidence.bonusId)||evidence.bonusId.length>120||!Number.isSafeInteger(evidence.amountPaise)||evidence.amountPaise<=0||!['tier','referral','milestone'].includes(evidence.kind))fail(409,'BONUS_NOT_VERIFIED');
    claim(next.bonusClaims,evidence.bonusId,c);
    command={...command,type:'credit',verifiedPaymentId:'reward_'+evidence.bonusId,amount:evidence.amountPaise};
    next.bonusClaims[evidence.bonusId]={partnerId:c.partnerId,operationId:c.id};
  }else if(c.type==='settle'){
    const evidence=own(state.settlementEvidence,c.evidenceId);
    const payout=own(current.payouts,c.payoutId);
    if(!record(evidence)||evidence.status!=='verified'||evidence.currency!=='INR'||evidence.partnerId!==c.partnerId||evidence.payoutId!==c.payoutId||!record(payout)||evidence.amountPaise!==payout.amount||!validId(evidence.reference))fail(409,'SETTLEMENT_NOT_VERIFIED');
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
