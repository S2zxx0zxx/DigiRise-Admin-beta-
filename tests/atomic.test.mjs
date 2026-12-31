import {test} from 'node:test';import assert from 'node:assert/strict';
import {atomic} from '../server/atomic.mjs';
test('cold local null retries with server state and commits real update',async()=>{
 const ref={async transaction(update){assert.equal(update(null),null);const next=update({balance:10});return {committed:true,snapshot:{val:()=>next}}}};
 const result=await atomic(ref,state=>{if(!state)throw Error('missing account');return {balance:state.balance-1}});assert.deepEqual(result,{balance:9});
});
test('authoritative rejected no-op is not reported as success',async()=>{
 const state={balance:0};const ref={async transaction(update){assert.equal(update(state),state);return {committed:true,snapshot:{val:()=>state}}}};
 await assert.rejects(()=>atomic(ref,()=>{throw Error('Insufficient balance')}),/Insufficient balance/);
});
