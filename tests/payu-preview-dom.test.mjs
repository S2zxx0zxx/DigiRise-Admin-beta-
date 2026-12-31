import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderPayuTestCheckout} from '../js/secure-workspace.mjs';
function fakeNode(tag){return {tag,children:[],attrs:{},textContent:'',append(...kids){for(const kid of kids){kid.parent=this;this.children.push(kid)}},setAttribute(k,v){this.attrs[k]=v},querySelector(s){return this.children.find(c=>s==='[data-payu-preview]'&&Object.hasOwn(c.attrs,'data-payu-preview'))},remove(){this.parent.children=this.parent.children.filter(c=>c!==this)}}}
const all=n=>[n,...n.children.flatMap(all)];
const text=n=>all(n).map(x=>x.textContent).join(' ');
const quote={revision:1,amountPaise:2499900};
test('Founder only explicit sandbox preview produces local approved amount and no actionable payment form/link',()=>{
 const prior=globalThis.document;globalThis.document={createElement:fakeNode};try{
  assert.equal(renderPayuTestCheckout('partner',{status:'not_started',payuPreview:true},quote),null);
  assert.equal(renderPayuTestCheckout('founder',{status:'not_started'},quote),null);
  const n=renderPayuTestCheckout('founder',{status:'not_started',payuPreview:true},quote);const button=all(n).find(x=>x.tag==='button');assert.equal(button.type,'button');button.onclick();button.onclick();
  assert.match(text(n),/24,999\.00/);assert.match(text(n),/No payment is submitted/);assert.equal(all(n).filter(x=>Object.hasOwn(x.attrs,'data-payu-preview')).length,1);assert.ok(all(n).every(x=>!['form','a','iframe'].includes(x.tag)));
 }finally{globalThis.document=prior}
});
test('review lock/capture/conflict messaging exposes no payment button or paid claim',()=>{
 const prior=globalThis.document;globalThis.document={createElement:fakeNode};try{
 for(const [status,pattern] of [['payu_test_noncapture_review_required',/No final reversal or safe retry proven/],['payu_test_review_required',/remain locked/],['payu_test_captured_review_required',/no live payment, credit, or invoice confirmed/],['payu_test_conflict_review_required',/new checkout locked/]]){const n=renderPayuTestCheckout('founder',{status,payuPreview:true},quote);assert.match(text(n),pattern);assert.ok(all(n).every(x=>x.tag!=='button'));}
 }finally{globalThis.document=prior}
});
