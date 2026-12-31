import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validSandboxOrigin,validSandboxView,validSandboxForm,sandboxForm} from '../js/payu-test-handoff.mjs';
const origin='https://isolated-staging.digiriseindia.tech',txn='drp_0123456789abcdef0123';
const prior={testMode:true,transactionReference:txn,amountPaise:2499900,currency:'INR',status:'sandbox_ready'};
const callback=origin+'/api/payu-return';
const response={...prior,status:'sandbox_form_ready',expiresInSeconds:180,form:{action:'https://test.payu.in/_payment',method:'POST',fields:{key:'fixture',txnid:txn,amount:'24999.00',productinfo:'DigiRise sandbox quote',firstname:'Sandbox',email:'sandbox@example.invalid',phone:'9999999999',udf1:'digirise-test',udf2:'',udf3:'',udf4:'',udf5:'',surl:callback,furl:callback,hash:'a'.repeat(128)}}};
test('sandbox browser form allowlists exact origin, transport, amount, callback, synthetic identity and field set',()=>{
 assert.ok(validSandboxOrigin(origin));assert.ok(validSandboxView(prior));assert.ok(validSandboxForm(response,prior,origin));
 for(const u of ['http://isolated-staging.digiriseindia.tech','https://www.digiriseindia.tech','https://digiriseindia.tech','https://test.example.invalid','https://staging.digiriseindia.tech:8080'])assert.equal(validSandboxForm(response,prior,u),false);
 for(const bad of [{...response,expiresInSeconds:181},{...response,expiresInSeconds:0},{...response,amountPaise:1},{...response,form:{...response.form,action:'https://secure.payu.in/_payment'}},{...response,form:{...response.form,fields:{...response.form.fields,amount:'1.00'}}},{...response,form:{...response.form,fields:{...response.form.fields,surl:'https://foo.example.invalid'}}},{...response,form:{...response.form,fields:{...response.form.fields,email:'real@example.invalid'}}},{...response,form:{...response.form,fields:{...response.form.fields,salt:'secret'}}}])assert.equal(validSandboxForm(bad,prior,origin),false);
});
test('form generation never submits; explicit click cannot resubmit or use changed destination',()=>{
 let submissions=0;const doc={createElement(tag){return{tag,children:[],append(n){this.children.push(n)},addEventListener(event,fn){this[event]=fn},submit(){submissions++}}}};
 const form=sandboxForm(doc,response,prior,origin);assert.equal(submissions,0);assert.equal(form.action,'https://test.payu.in/_payment');assert.equal(form.method,'POST');assert.equal(form.children.at(-1).type,'submit');
 let prevented=0;form.submit=()=>{throw Error('Unexpected automatic submit')};
 // Listener is stored in this minimal fixture as submit; exercise separately.
 const doc2={createElement(tag){return{tag,children:[],events:{},append(n){this.children.push(n)},addEventListener(event,fn){this.events[event]=fn}}}};
 const f=sandboxForm(doc2,response,prior,origin);f.events.submit({preventDefault(){prevented++}});assert.equal(prevented,0);assert.equal(f.children.at(-1).disabled,true);
 f.events.submit({preventDefault(){prevented++}});assert.equal(prevented,1);
 const altered=sandboxForm(doc2,response,prior,origin);altered.action='https://secure.payu.in/_payment';altered.events.submit({preventDefault(){prevented++}});assert.equal(prevented,2);let now=0;const late=sandboxForm(doc2,response,prior,origin,()=>now);now=180000;late.events.submit({preventDefault(){prevented++}});assert.equal(prevented,3);
});

test('static sandbox page declares actual HTTP anti-framing/no-store policy while workspace CSP stays isolated',()=>{
 const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
 const headers=source=>Object.fromEntries(config.headers.find(x=>x.source===source).headers.map(x=>[x.key.toLowerCase(),x.value]));
 const sandbox=headers('/payu-test-handoff.html'),workspace=headers('/identity.html');
 assert.match(sandbox['content-security-policy'],/frame-ancestors 'none'/);assert.match(sandbox['content-security-policy'],/form-action https:\/\/test\.payu\.in\/_payment/);assert.match(sandbox['cache-control'],/no-store/);assert.equal(sandbox['x-frame-options'],'DENY');assert.equal(sandbox['x-content-type-options'],'nosniff');assert.equal(sandbox['referrer-policy'],'no-referrer');
 assert.match(workspace['content-security-policy'],/form-action 'self'/);assert.ok(!workspace['content-security-policy'].includes('payu.in'));
 const source=readFileSync(new URL('../js/payu-test-handoff.mjs',import.meta.url),'utf8');assert.ok(source.includes('window.top!==window.self'));
});
