// Trusted gateway -> existing private deal projection. Not a lead creation API,
// payment authority, marketing consent, or browser-accessible Firebase write.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {FinanceError} from './finance.mjs';
const fail=(status,code)=>{throw new FinanceError(status,code)};
const invalid=()=>fail(400,'INVALID_PROJECTION');
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
const record=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
const exact=(o,keys)=>record(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const keyPattern=/^[A-Za-z0-9_-]{1,128}$/;
const kinds=new Set(['project','contact','audit','plan','cart','quotation','consultation','partner','feedback']);
const statuses=new Set(['new','qualified','closed','cancelled']);
const allowedMoves={new:['new','qualified','closed','cancelled'],qualified:['qualified','closed','cancelled'],closed:['closed'],cancelled:['cancelled']};
const wings=new Set(['Digital','Technology','Automation','Intelligence','Media','Partners']);
const units=new Set(['SKU','asset','campaign','design','month','product scope','project','video']);
const fields=['kind','name','email','phone','company','website','wings','budget','message','planId','tenure','serviceIds','marketingConsent','noticeVersion'];
const sha=(s)=>createHash('sha256').update(JSON.stringify(s)).digest('hex');
const safeKey=k=>typeof k==='string'&&keyPattern.test(k)&&!['__proto__','constructor','prototype'].includes(k);
const field=(v,max,required=false)=>{
 if(v===undefined&&!required)return undefined;
 if(typeof v!=='string'||v.length>max||/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(v))invalid();
 const s=v.trim().normalize('NFC');if(s.length>max||required&&!s)invalid();return s||undefined;
};
const keys=(a,max,check)=>{
 if(a===undefined)return undefined;
 if(!Array.isArray(a)||a.length>max||a.some(x=>!check(x))||new Set(a).size!==a.length)invalid();
 return [...a].sort();
};
const safeMinor=(n,allowZero=false)=>Number.isSafeInteger(n)&&(allowZero?n>=0:n>0);
export function validProjectionSecret(value){return typeof value==='string'&&value.length>=32&&value.length<=256&&!/\s/u.test(value)}
export const projectionDealId=leadId=>{if(typeof leadId!=='string'||!uuid.test(leadId))invalid();return 'gateway_'+leadId};
function parseData(input,kind){
 if(!record(input)||Object.keys(input).some(k=>!fields.includes(k))||input.kind!==kind||input.noticeVersion!=='DR-LEADS-001'||typeof input.marketingConsent!=='boolean')invalid();
 const name=field(input.name,100,true),email=field(input.email,180,true);
 if(email!==email.toLowerCase()||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(email))invalid();
 const phone=field(input.phone,32),company=field(input.company,160),website=field(input.website,500),budget=field(input.budget,100),message=field(input.message,1500),planId=field(input.planId,40);
 if(phone&&!/^\+?[0-9 ()-]{5,32}$/.test(phone))invalid();
 if(website){let url;try{url=new URL(website)}catch{invalid()}if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!url.hostname)invalid()}
 const selectedWings=keys(input.wings,6,x=>wings.has(x)),serviceIds=keys(input.serviceIds,60,safeKey);
 if(planId&&!safeKey(planId)||input.tenure!==undefined&&(!planId||![1,3,6,12].includes(input.tenure))||planId&&(input.tenure===undefined||serviceIds?.length)||
    kind==='plan'&&!planId||kind==='cart'&&!serviceIds?.length||kind==='project'&&!message)invalid();
 return {kind,name,email,...(phone?{phone}:{}),...(company?{company}:{}),...(website?{website}:{}),...(selectedWings?.length?{wings:selectedWings}:{}),...(budget?{budget}:{}),...(message?{message}:{}),...(planId?{planId,tenure:input.tenure}:{}),...(serviceIds?.length?{serviceIds}:{}),marketingConsent:input.marketingConsent,noticeVersion:input.noticeVersion};
}
function parseEstimate(input,data){
 const base=['catalogVersion','currency','nonbinding','taxesAndExternalCostsExcluded'];
 if(input===null){if(data.planId||data.serviceIds?.length)invalid();return null}
 if(!record(input)||!safeKey(input.catalogVersion)||input.currency!=='INR'||input.nonbinding!==true||input.taxesAndExternalCostsExcluded!==true)invalid();
 const common={catalogVersion:input.catalogVersion,currency:'INR',nonbinding:true,taxesAndExternalCostsExcluded:true};
 if(data.planId){
  if(!exact(input,[...base,'planId','months','discountPercent','standardMonthlyMinor','contractSubtotalMinor','savingsMinor'])||input.planId!==data.planId||input.months!==data.tenure||!Number.isInteger(input.discountPercent)||input.discountPercent<0||input.discountPercent>=100||
     !safeMinor(input.standardMonthlyMinor)||!safeMinor(input.contractSubtotalMinor)||!safeMinor(input.savingsMinor,true)||BigInt(input.standardMonthlyMinor)*BigInt(input.months)!==BigInt(input.contractSubtotalMinor)+BigInt(input.savingsMinor))invalid();
  return {...common,planId:data.planId,months:data.tenure,discountPercent:input.discountPercent,standardMonthlyMinor:input.standardMonthlyMinor,contractSubtotalMinor:input.contractSubtotalMinor,savingsMinor:input.savingsMinor};
 }
 if(!data.serviceIds?.length||!exact(input,[...base,'items','monthlySubtotalMinor','otherSubtotalMinor'])||!Array.isArray(input.items)||input.items.length!==data.serviceIds.length||!safeMinor(input.monthlySubtotalMinor,true)||!safeMinor(input.otherSubtotalMinor,true))invalid();
 const items=input.items.map(x=>{if(!exact(x,['id','unit','startingPriceMinor'])||!safeKey(x.id)||!units.has(x.unit)||!safeMinor(x.startingPriceMinor))invalid();return {id:x.id,unit:x.unit,startingPriceMinor:x.startingPriceMinor}}).sort((a,b)=>a.id.localeCompare(b.id,'en'));
 if(items.map(x=>x.id).sort().join('\n')!==data.serviceIds.join('\n'))invalid();
 const sum=(month)=>items.filter(x=>(x.unit==='month')===month).reduce((a,x)=>a+BigInt(x.startingPriceMinor),0n);
 if(sum(true)!==BigInt(input.monthlySubtotalMinor)||sum(false)!==BigInt(input.otherSubtotalMinor))invalid();
 return {...common,items,monthlySubtotalMinor:input.monthlySubtotalMinor,otherSubtotalMinor:input.otherSubtotalMinor};
}
export function verifyProjectionEnvelope(envelope,secret,now=Date.now()){
 if(!validProjectionSecret(secret))fail(503,'PROJECTION_NOT_CONFIGURED');
 if(!exact(envelope,['version','timestamp','payload','signature'])||envelope.version!==1||!Number.isSafeInteger(now)||!Number.isSafeInteger(envelope.timestamp)||Math.abs(Math.floor(now/1000)-envelope.timestamp)>300||
    typeof envelope.payload!=='string'||envelope.payload.length>32_768||!/^[A-Za-z0-9_-]+$/.test(envelope.payload)||typeof envelope.signature!=='string'||!/^\p{ASCII_Hex_Digit}{64}$/u.test(envelope.signature))fail(401,'PROJECTION_SIGNATURE_INVALID');
 const digest=createHmac('sha256',secret).update(String(envelope.timestamp)+'\n'+envelope.payload).digest();
 if(!timingSafeEqual(digest,Buffer.from(envelope.signature,'hex')))fail(401,'PROJECTION_SIGNATURE_INVALID');
 let payload;try{
  const bytes=Buffer.from(envelope.payload,'base64url');if(bytes.length>24_576||bytes.toString('base64url')!==envelope.payload)invalid();
  payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }catch(e){if(e instanceof FinanceError)throw e;invalid()}
 return parseProjection(payload,now);
}
export function parseProjection(input,now){
 if(!exact(input,['jobId','reference','contactId','kind','data','estimate','status','createdAt'])||typeof input.reference!=='string'||!input.reference.startsWith('DR-')||!uuid.test(input.reference.slice(3))||
    typeof input.contactId!=='string'||!uuid.test(input.contactId)||!kinds.has(input.kind)||!statuses.has(input.status)||typeof input.jobId!=='string')invalid();
 const leadId=input.reference.slice(3),match=/^([0-9a-f-]{36}):([1-9][0-9]{0,5}):portal$/.exec(input.jobId);
 if(!match||match[1]!==leadId)invalid();
 if(typeof input.createdAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.createdAt))invalid();
 const createdAt=Date.parse(input.createdAt);
 if(!Number.isSafeInteger(createdAt)||createdAt<=0||new Date(createdAt).toISOString()!==input.createdAt||!Number.isSafeInteger(now)||createdAt>now+300_000)invalid();
 const data=parseData(input.data,input.kind);
 const estimate=parseEstimate(input.estimate,data);
 const immutable={leadId,reference:input.reference,contactId:input.contactId,kind:input.kind,data,estimate,createdAt};
 return {...immutable,jobId:input.jobId,version:Number(match[2]),status:input.status,immutableDigest:sha(immutable),fingerprint:sha({...immutable,version:Number(match[2]),status:input.status})};
}
export function projectAcceptedLead(state,p,now){
 if(!state||state.schemaVersion!==1||state.enabled!==true||state.migrationAccepted!==true||state.business?.enabled!==true)fail(503,'WORKSPACE_NOT_READY');
 if(!Number.isSafeInteger(now)||now<0)fail(500,'INVALID_TIME');
 const dealId=projectionDealId(p.leadId);
 const old=own(state.business.deals,dealId),versionKey='v'+p.version;
 const receipt=own(old?.projectionReceipts,versionKey);
 if(old&&(!old.canonicalLead||old.canonicalLead.id!==p.leadId||old.canonicalLead.immutableDigest!==p.immutableDigest))fail(409,'PROJECTION_CONFLICT');
 if(receipt){if(receipt!==p.fingerprint)fail(409,'PROJECTION_CONFLICT');return state}
 if(old&&(p.version<=old.canonicalLead.version||!allowedMoves[old.canonicalLead.status]?.includes(p.status)))fail(409,'PROJECTION_VERSION_CONFLICT');
 if(Buffer.byteLength(JSON.stringify(state))>2_000_000||Object.keys(old?.projectionReceipts||{}).length>=100)fail(503,'WORKSPACE_CAPACITY_REACHED');
 const next=structuredClone(state),b=next.business;b.deals??={};b.audit??={};
 const auditId='projection_'+p.leadId+'_'+versionKey;
 if(own(b.audit,auditId))fail(409,'PROJECTION_CONFLICT');
 if(old){
  const d=b.deals[dealId];d.canonicalLead.version=p.version;d.canonicalLead.status=p.status;d.updatedAt=now;
  d.projectionReceipts??={};d.projectionReceipts[versionKey]=p.fingerprint;
 }else{
  // An accepted website lead is not a won deal, invoice, recognized revenue,
  // authorized quote or approved contact sharing to any partner.
  b.deals[dealId]={
   id:dealId,name:p.data.name,contact:p.data.email,serviceName:p.data.planId||(p.data.serviceIds?.length?'Custom service stack ('+p.data.serviceIds.length+')':'Website inquiry'),createdAt:p.createdAt,updatedAt:now,
   canonicalLead:{id:p.leadId,reference:p.reference,contactId:p.contactId,version:p.version,status:p.status,kind:p.kind,immutableDigest:p.immutableDigest},
   intakeDetails:p.data,...(p.estimate?{intakeEstimate:p.estimate}:{}),projectionReceipts:{[versionKey]:p.fingerprint},assignmentVersion:0
  };
 }
 b.audit[auditId]={id:auditId,actorUid:'gateway-intake-projection',role:'integration',action:'canonical_lead_projected',target:dealId,createdAt:now,version:p.version};
 if(Buffer.byteLength(JSON.stringify(next))>2_000_000)fail(503,'WORKSPACE_CAPACITY_REACHED');
 return next;
}
