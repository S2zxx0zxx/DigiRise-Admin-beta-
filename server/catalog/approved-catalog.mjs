// Byte-identical server-only catalog snapshot of DigiRise-India MAIN. The
// separate repository's active catalog must be re-verified before activation.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {calculateTenure} from './tenure.mjs';
import {FinanceError} from '../finance.mjs';
export const CATALOG_SOURCE='a9830de7721ff41b4b01e33295c1975b9d234f12';
export const CATALOG_SHA='6014481d8c92fac9ca1f8a6b7b2260890bec4aa75e6728726f9f5192c13a08d9';
const TENURE_SHA='77396f268be63228b3fffcbf3527e9de6b270cdc69e9eb3442d513710d3745d5';
export const digestBytes=x=>createHash('sha256').update(x).digest('hex');
const bytes=readFileSync(new URL('./pricing.json',import.meta.url));
if(digestBytes(bytes)!==CATALOG_SHA||digestBytes(readFileSync(new URL('./tenure.mjs',import.meta.url)))!==TENURE_SHA)throw new Error('CATALOG_SNAPSHOT_MISMATCH');
const catalog=JSON.parse(bytes),plans=new Map([...catalog.plans,catalog.essentials].map(p=>[p.id,p])),services=new Map(catalog.catalog.map(s=>[s.id,s]));
const fail=(code)=>{throw new FinanceError(409,code)};
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
export const CATALOG_VERSION=catalog.version;
export function catalogView(){return {version:CATALOG_VERSION,sha256:CATALOG_SHA,currency:catalog.currency,sourceCommit:CATALOG_SOURCE,tenures:[...catalog.tenures],tenureDiscounts:catalog.tenureDiscounts.map(x=>({...x})),plans:[...plans.values()].map(x=>({id:x.id,name:x.name,standardMonthlyPaise:x.price*100})),services:[...services.values()].map(x=>({id:x.id,name:x.name,unit:x.unit,startingPricePaise:x.price*100}))}}
export function priceSelection(input,version,sha){
 if(version!==CATALOG_VERSION||sha!==CATALOG_SHA)fail('CATALOG_VERSION_MISMATCH');
 if(input?.kind==='plan'){
  if(!exact(input,['kind','planId','months'])||!plans.has(input.planId)||!catalog.tenures.includes(input.months))fail('CATALOG_SELECTION_INVALID');
  const p=plans.get(input.planId),q=calculateTenure(p.price,input.months,catalog.tenureDiscounts);
  return {selection:{kind:'plan',planId:p.id,months:q.months},lines:[{id:p.id,name:p.name,unit:'month',unitPricePaise:p.price*100,quantity:q.months,lineAmountPaise:q.original*100}],discountPaise:q.savings*100,baseAmountPaise:q.total*100};
 }
 if(!exact(input,['kind','serviceIds','months'])||input.kind!=='services'||!catalog.tenures.includes(input.months)||!Array.isArray(input.serviceIds)||input.serviceIds.length<1||input.serviceIds.length>60||new Set(input.serviceIds).size!==input.serviceIds.length||input.serviceIds.some(x=>!services.has(x)))fail('CATALOG_SELECTION_INVALID');
 const serviceIds=[...input.serviceIds].sort(),lines=serviceIds.map(id=>{const s=services.get(id),quantity=s.unit==='month'?input.months:1;return {id:s.id,name:s.name,unit:s.unit,unitPricePaise:s.price*100,quantity,lineAmountPaise:s.price*100*quantity}});
 if(!lines.some(x=>x.unit==='month')&&input.months!==1)fail('SERVICE_BILLING_PERIOD_INVALID');
 const baseAmountPaise=lines.reduce((a,x)=>a+x.lineAmountPaise,0);
 if(!Number.isSafeInteger(baseAmountPaise)||baseAmountPaise<=0)fail('CATALOG_SELECTION_INVALID');
 // Starting prices are not contractual by themselves: a human must review and
 // explicitly approve one of each selected scope, term, terms and acceptance.
 return {selection:{kind:'services',serviceIds,months:input.months},lines,discountPaise:0,baseAmountPaise};
}
