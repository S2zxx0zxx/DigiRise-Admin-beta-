import {createHash} from 'node:crypto';
import {reconcile} from './migration.mjs';
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
const canonical=x=>Array.isArray(x)?x.map(canonical):record(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const digest=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const finance=new Set(['partners','deals','payouts']);
const validKey=k=>typeof k==='string'&&k.length>0&&k.length<=128&&!/[\u0000-\u001f.\x24#\[\]\/]/.test(k)&&!['__proto__','prototype','constructor'].includes(k);
const exact=(x,keys)=>record(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function leafCount(x){
 if(!record(x)&&!Array.isArray(x))return 1;
 return Object.values(x).reduce((sum,v)=>sum+leafCount(v),0);
}
export function migrationInventory(input){
 if(!exact(input,['legacy','identityMap','paymentEvidence','payoutEvidence','confirmedPending'])||!record(input.legacy)||Buffer.byteLength(JSON.stringify(input))>10_000_000)throw Error('INVALID_MIGRATION_INPUT');
 const names=Object.keys(input.legacy).sort();
 if(!names.includes('partners')||names.some(k=>!validKey(k)))throw Error('INVALID_COLLECTION');
 return {version:1,inputDigest:digest(input),collections:names.map(name=>{
  const value=input.legacy[name];return {name,sha256:digest(value),topLevelRecords:record(value)||Array.isArray(value)?Object.keys(value).length:1,leafCount:leafCount(value),requiredDisposition:finance.has(name)?'reconcile_finance_and_preserve_archive':'preserve_private_archive'};
 })};
}
export function reviewedMigration(input,review){
 const inventory=migrationInventory(input);
 const bad=()=>({readyForReview:false,counts:null,issues:[{code:'COMPLETE_SOURCE_REVIEW_REQUIRED'}],state:null,inventory});
 if(!exact(review,['version','inputDigest','approvalReference','collections'])||review.version!==1||review.inputDigest!==inventory.inputDigest||typeof review.approvalReference!=='string'||!/^[A-Za-z0-9_-]{8,128}$/.test(review.approvalReference)||!Array.isArray(review.collections)||review.collections.length!==inventory.collections.length)return bad();
 const byName=new Map();
 for(const row of review.collections){
  if(!exact(row,['name','sha256','disposition'])||byName.has(row.name))return bad();byName.set(row.name,row);
 }
 for(const row of inventory.collections){const r=byName.get(row.name);if(r?.sha256!==row.sha256||r?.disposition!==row.requiredDisposition)return bad()}
 const result=reconcile(input);
 if(result.state){
  result.state.migrationAccepted=false;
  result.state.migrationReview={version:1,inputDigest:inventory.inputDigest,reviewDigest:digest(review),approvalReference:review.approvalReference,archiveRequired:true};
 }
 return {...result,inventory};
}
