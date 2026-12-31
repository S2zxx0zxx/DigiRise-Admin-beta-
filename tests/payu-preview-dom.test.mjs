import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderPayuTestCheckout} from '../js/secure-workspace.mjs';
function fakeNode(tag){return {tag,children:[],attrs:{},textContent:'',isConnected:true,select(){},append(...kids){for(const kid of kids){kid.parent=this;this.children.push(kid)}},setAttribute(k,v){this.attrs[k]=v},querySelector(s){return this.children.find(c=>s==='[data-payu-preview]'&&Object.hasOwn(c.attrs,'data-payu-preview'))},remove(){this.parent.children=this.parent.children.filter(c=>c!==this)}}}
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

test('separately admitted private synthetic handoff uses one explicit Founder command, no automatic navigation or payment',async()=>{
 const prior=globalThis.document,previousConfirm=globalThis.confirm,previousLocation=globalThis.location;
 globalThis.document={createElement:fakeNode};globalThis.confirm=()=>true;globalThis.location={origin:'https://isolated-staging.digiriseindia.tech'};
 try{
  const token='a'.repeat(43)+'.'+'b'.repeat(43),url=globalThis.location.origin+'/payu-test-handoff.html#'+token;
  let calls=0;
  const checkout={status:'not_started',payuPreview:true,payuHandoff:true};
  const actions={issue:async()=>{calls++;return{status:'sandbox_handoff_created',url,expiresInSeconds:900}}};
  assert.equal(renderPayuTestCheckout('partner',checkout,quote,actions),null);
  const n=renderPayuTestCheckout('founder',checkout,quote,actions),button=all(n).find(x=>x.textContent==='Prepare private PayU sandbox handoff');
  assert.equal(calls,0);await button.onclick();await button.onclick();assert.equal(calls,1);
  assert.equal(all(n).find(x=>x.attrs['aria-label']==='Private synthetic sandbox handoff link').value,url);
  assert.ok(all(n).every(x=>!['form','a','iframe'].includes(x.tag)));
  const other=renderPayuTestCheckout('founder',checkout,quote,{issue:async()=>({status:'sandbox_handoff_created',url:'https://www.digiriseindia.tech/payu-test-handoff.html#'+token,expiresInSeconds:900})});
  await all(other).find(x=>x.textContent==='Prepare private PayU sandbox handoff').onclick();
  assert.equal(all(other).some(x=>x.attrs['aria-label']==='Private synthetic sandbox handoff link'),false);
  assert.match(text(other),/do not issue a replacement/);
 }finally{globalThis.document=prior;globalThis.confirm=previousConfirm;globalThis.location=previousLocation}
});

test('only explicitly unoffered handoff status presents same-attempt access recovery controls',async()=>{
 const prior=globalThis.document,previousConfirm=globalThis.confirm,previousLocation=globalThis.location;
 globalThis.document={createElement:fakeNode};globalThis.confirm=()=>true;globalThis.location={origin:'https://isolated-staging.digiriseindia.tech'};
 try{
  let revokes=0,rotations=0;const token='a'.repeat(43)+'.'+'b'.repeat(43),url=globalThis.location.origin+'/payu-test-handoff.html#'+token;
  const checkout={status:'payu_test_handoff_unoffered',payuHandoffGeneration:2,canReissueHandoff:true,canRevokeHandoff:true};
  const actions={reissue:async()=>{rotations++;return {status:'sandbox_handoff_created',url,expiresInSeconds:900}},revoke:async()=>{revokes++;return {status:'sandbox_handoff_revoked'}}};
  const n=renderPayuTestCheckout('founder',checkout,quote,actions),rotate=all(n).find(x=>x.textContent==='Reissue same unused PayU sandbox handoff'),revoke=all(n).find(x=>x.textContent==='Revoke unused PayU sandbox handoff');
  await rotate.onclick();await revoke.onclick();assert.equal(rotations,1);assert.equal(revokes,0);assert.equal(revoke.disabled,true);
  const n2=renderPayuTestCheckout('founder',checkout,quote,actions);await all(n2).find(x=>x.textContent==='Revoke unused PayU sandbox handoff').onclick();assert.equal(revokes,1);assert.match(text(n2),/Same quote and attempt remain locked/);
  const locked=renderPayuTestCheckout('founder',{...checkout,status:'payu_test_review_required'},quote,actions);assert.ok(all(locked).every(x=>x.tag!=='button'));
  assert.equal(renderPayuTestCheckout('partner',checkout,quote,actions),null);
 }finally{globalThis.document=prior;globalThis.confirm=previousConfirm;globalThis.location=previousLocation}
});
