// Server domain core. Storage adapter must run transition atomically against a versioned record.
const integer=(value,label)=>{if(!Number.isSafeInteger(value)||value<0)throw new Error('Invalid '+label);return value};
const positive=(value,label)=>{integer(value,label);if(!value)throw new Error('Invalid '+label);return value};
const id=(v)=>{if(typeof v!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(v)||['__proto__','constructor','prototype'].includes(v))throw new Error('Invalid ID');return v};
export function commissionPaise(amount,basisPoints){positive(amount,'payment');integer(basisPoints,'rate');if(basisPoints>10000)throw new Error('Invalid rate');return Number((BigInt(amount)*BigInt(basisPoints)+5000n)/10000n)}
export function balance(state){const values=Object.values(state.entries||{});let credits=0,debits=0,reserved=0;for(const e of values){positive(e.amount,'entry');if(e.type==='credit')credits+=e.amount;else if(e.type==='debit'||e.type==='reversal')debits+=e.amount;else throw new Error('Invalid entry type')}for(const p of Object.values(state.payouts||{})){positive(p.amount,'payout');if(p.status==='reserved')reserved+=p.amount}for(const n of [credits,debits,reserved])integer(n,'total');return {credits,debits,reserved,available:credits-debits-reserved}}
export function transition(previous,command,actor){
 if(!actor||!['founder','partner'].includes(actor.role)||!actor.uid)throw new Error('Unauthorized');
 const op=id(command.id),partner=id(command.partnerId);
 if(actor.role==='partner'&&actor.partnerId!==partner)throw new Error('Forbidden');
 if(previous.partnerId!==partner)throw new Error('Wrong ledger');
 const next=structuredClone(previous);next.entries??={};next.payouts??={};next.operations??={};
 if(Object.hasOwn(next.operations,op)){const old=next.operations[op];if(old.actor!==actor.uid||old.fingerprint!==JSON.stringify(command))throw new Error('Idempotency conflict');return previous}
 if(command.type==='credit'){
  if(actor.role!=='founder')throw new Error('Forbidden');
  const payment=id(command.verifiedPaymentId);if(Object.hasOwn(next.entries,'credit_'+payment))throw new Error('Already credited');
  next.entries['credit_'+payment]={type:'credit',amount:positive(command.amount,'credit'),source:payment};
 }else if(command.type==='reverse'){
  if(actor.role!=='founder')throw new Error('Forbidden');
  const payment=id(command.verifiedPaymentId),credit=next.entries['credit_'+payment];
  const amount=positive(command.amount,'reversal');
  const prior=Object.values(next.entries).filter(e=>e.type==='reversal'&&e.source===payment).reduce((sum,e)=>sum+e.amount,0);
  if(!credit||credit.type!=='credit'||credit.reward===true||!Number.isSafeInteger(prior)||prior+amount>credit.amount)throw new Error('Unreconciled reversal');
  next.entries['reversal_'+op]={type:'reversal',amount,source:payment};
 }else if(command.type==='reserve'){
  const p=id(command.payoutId);if(Object.hasOwn(next.payouts,p))throw new Error('Already exists');
  const amount=positive(command.amount,'payout');if(amount>balance(next).available)throw new Error('Insufficient balance');
  next.payouts[p]={amount,status:'reserved'};
 }else if(command.type==='settle'||command.type==='reject'){
  if(actor.role!=='founder')throw new Error('Forbidden');
  const p=id(command.payoutId),record=Object.hasOwn(next.payouts,p)?next.payouts[p]:null;
  if(!record||record.status!=='reserved')throw new Error('Invalid transition');
  if(command.type==='settle'){const reference=id(command.reference);if(Object.values(next.payouts).some(x=>x.reference===reference))throw new Error('Duplicate reference');record.reference=reference;record.status='settled';next.entries['debit_'+p]={type:'debit',amount:record.amount,source:p}}else record.status='rejected';
 }else throw new Error('Unknown command');
 // A verified refund reversal after payout can create an accounting shortfall.
 // Preserve the event and previous paid payout; no new reserve may spend it.
 const after=balance(next).available,before=balance(previous).available;
 if(after<0&&command.type!=='reverse'&&!(before<0&&after>=before))throw new Error('Negative balance');
 next.operations[op]={actor:actor.uid,fingerprint:JSON.stringify(command)};return next;
}
