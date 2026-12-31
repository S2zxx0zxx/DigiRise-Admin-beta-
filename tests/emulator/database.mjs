import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getDatabase} from 'firebase-admin/database';
import {provider} from '../../server/firebase-finance.mjs';
import {intakeProjectionProvider} from '../../server/firebase-intake-projection.mjs';
import {parseProjection,projectionDealId} from '../../server/intake-projection.mjs';
import {businessProvider} from '../../server/firebase-business.mjs';
import {checkoutProvider} from '../../server/firebase-checkout.mjs';
import {quotePreview,quoteCommand,quoteCommandResult} from '../../server/quote-approval.mjs';
import {CATALOG_VERSION,CATALOG_SHA} from '../../server/catalog/approved-catalog.mjs';

// Hard gate: never run on an external host or real project.
assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST,'127.0.0.1:9009');
const projectId='demo-digirise-os';
const env=await initializeTestEnvironment({projectId,database:{host:'127.0.0.1',port:9009,rules:await readFile('security/database.v3.candidate.rules.json','utf8')}});
const app=initializeApp({projectId,databaseURL:'http://127.0.0.1:9009/?ns='+projectId},'digirise-os-v3');
const db=getDatabase(app);
try{
 const root={
  schemaVersion:1,enabled:true,
  members:{p1:{active:true,partnerId:'P1'},p2:{active:true,partnerId:'P2'}},
  ledgers:{P1:{partnerId:'P1',entries:{},payouts:{},operations:{}},P2:{partnerId:'P2',entries:{},payouts:{},operations:{}}},
  paymentEvidence:{E:{status:'verified',currency:'INR',partnerId:'P1',paymentId:'PAY',amountPaise:1000000,commissionBps:1000}},
  payoutDestinations:{P1:{status:'verified',partnerId:'P1',destinationId:'D1'}}
 };
 await db.ref().set({v3Finance:root,partners:{P1:{synthetic:true}},settings:{synthetic:true}});
 for(const client of [env.unauthenticatedContext(),env.authenticatedContext('anon'),env.authenticatedContext('p1',{role:'partner',partnerCode:'P1'}),env.authenticatedContext('owner',{role:'founder'})]){
  const clientDb=client.database();
  for(const path of ['partners','partners/P1','settings','v3Finance','v3Finance/ledgers/P1','v3Identity']){
   await assertFails(clientDb.ref(path).once('value'));
   await assertFails(clientDb.ref(path).set({forbidden:true}));
  }
 }
 const adapter=provider(),founder={uid:'owner',role:'founder',recent:true},partner={uid:'p1',role:'partner'};
 await adapter.write(founder,{type:'credit',id:'CREDIT',partnerId:'P1',evidenceId:'E'});
 assert.equal((await adapter.read(partner,'P1')).available,100000);
 await assert.rejects(()=>adapter.read(partner,'P2'),e=>e.code==='PARTNER_FORBIDDEN');
 const results=await Promise.allSettled([
  adapter.write(partner,{type:'reserve',id:'OP1',partnerId:'P1',payoutId:'OUT1',amount:80000}),
  adapter.write(partner,{type:'reserve',id:'OP2',partnerId:'P1',payoutId:'OUT2',amount:80000})
 ]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const final=await adapter.read(partner,'P1');
 assert.equal(final.reserved,80000);assert.equal(final.available,20000);
 const snapshot=(await db.ref('v3Finance/ledgers/P1/payouts').get()).val();
 assert.equal(Object.keys(snapshot).length,1);
 const refundRoot=structuredClone(root);
 refundRoot.paymentEvidence={pay_REV:{status:'verified',currency:'INR',partnerId:'P1',paymentId:'pay_REV',amountPaise:100000,commissionBps:1000,commissionRefundPolicy:'proportional_net_v1'}};
 await db.ref('v3Finance').set(refundRoot);
 await adapter.write(founder,{type:'credit',id:'RCREDIT',partnerId:'P1',evidenceId:'pay_REV'});
 await db.ref('v3Finance/paymentEvidence/pay_REV').update({status:'disputed',refundReportedPaise:50000});
 await db.ref('v3Finance/refundEvidence/rfnd_REV').set({refundId:'rfnd_REV',paymentId:'pay_REV',partnerId:'P1',currency:'INR',status:'processed',amountPaise:50000});
 const reversal={type:'reconcileRefunds',id:'REVERSAL',partnerId:'P1',evidenceId:'pay_REV'};
 const reconciliations=await Promise.allSettled([adapter.write(founder,reversal),adapter.write(founder,reversal)]);
 assert.equal(reconciliations.filter(r=>r.status==='fulfilled').length,2);
 const reversed=await adapter.read(partner,'P1');
 assert.equal(reversed.reversed,5000);assert.equal(reversed.available,5000);
 const entries=(await db.ref('v3Finance/ledgers/P1/entries').get()).val();
 assert.equal(Object.keys(entries).length,2);assert.equal(entries.credit_pay_REV.amount,10000);
 const intakeRoot=structuredClone(root);intakeRoot.migrationAccepted=true;intakeRoot.business={enabled:true};
 await db.ref('v3Finance').set(intakeRoot);
 const leadId='12345678-1234-4234-8234-123456789abc',createdAt=Date.now()-1000;
 const lead=parseProjection({jobId:leadId+':1:portal',reference:'DR-'+leadId,contactId:'22345678-1234-4234-8234-123456789abc',kind:'contact',data:{kind:'contact',name:'Synthetic inquiry',email:'fixture@example.invalid',marketingConsent:false,noticeVersion:'DR-LEADS-001'},estimate:null,status:'new',createdAt:new Date(createdAt).toISOString()},Date.now());
 const gateway=intakeProjectionProvider();
 const projectionResults=await Promise.allSettled([gateway.project(lead,Date.now()),gateway.project(lead,Date.now())]);
 assert.equal(projectionResults.filter(r=>r.status==='fulfilled').length,2);
 const business=businessProvider(),canonicalId=projectionDealId(leadId);
 assert.equal((await business.read(founder,'deals')).items.length,1);
 assert.equal((await business.read(partner,'deals')).items.length,0);
 await business.write(founder,{type:'assignCanonicalLead',id:'ASSIGN_LEAD',dealId:canonicalId,partnerId:'P1',expectedAssignmentVersion:0,authorizationConfirmed:true,reason:'Synthetic authorized assignment'},Date.now());
 assert.equal((await business.read(partner,'deals')).items.length,1);
 assert.equal((await business.read({uid:'p2',role:'partner'},'deals')).items.length,0);
 const projected=(await db.ref('v3Finance/business/deals').get()).val();
 assert.equal(Object.keys(projected).length,1);assert.equal(Object.keys(projected[canonicalId].projectionReceipts).length,1);
 await assertFails(env.authenticatedContext('p1',{role:'partner'}).database().ref('v3Finance/business/deals/'+canonicalId).once('value'));
 await db.ref('v3Finance/quoteApprovalEnabled').set(true);
 const quoteLead='12345678-1234-4234-8234-123456789abd',quoteNow=Date.now();
 const quoteProjection=parseProjection({jobId:quoteLead+':1:portal',reference:'DR-'+quoteLead,contactId:'22345678-1234-4234-8234-123456789abd',kind:'contact',data:{kind:'contact',name:'Synthetic quotation',email:'quote@example.invalid',marketingConsent:false,noticeVersion:'DR-LEADS-001'},estimate:null,status:'new',createdAt:new Date(quoteNow).toISOString()},quoteNow);
 await gateway.project(quoteProjection,quoteNow);
 const quoteStore=checkoutProvider();
 const quoteRequest={action:'preview',leadId:quoteLead,catalogVersion:CATALOG_VERSION,catalogSha256:CATALOG_SHA,selection:{kind:'plan',planId:'foundation',months:3},taxPaise:0,externalCostsExcluded:true};
 const preview=quotePreview(await quoteStore.read(),founder,quoteRequest,quoteNow);
 const approve={...quoteRequest,action:'approve',operationId:'QUOTE_APPROVE_SYNTHETIC',expectedSelectionDigest:preview.selectionDigest,expectedTotalPaise:preview.totalAmountPaise,expectedLeadVersion:preview.leadVersion,expectedAssignmentVersion:preview.assignmentVersion,expectedQuoteRevision:preview.quoteRevision,scopeText:'Fixture approved scope of work',termsText:'Fixture agreed upfront terms',contractVersion:'FixtureContract',acceptanceReference:'FixtureDocument',taxTreatmentReference:'FixtureTax',expiryHours:24,milestoneLabels:['Scope accepted'],attribution:'none',commissionPolicyId:null,approvalConfirmed:true,customerAcceptanceConfirmed:true,taxTreatmentConfirmed:true};
 const approvedQuotes=await Promise.allSettled([quoteStore.atomic(s=>quoteCommand(s,founder,approve,quoteNow)),quoteStore.atomic(s=>quoteCommand(s,founder,approve,quoteNow))]);
 assert.equal(approvedQuotes.filter(r=>r.status==='fulfilled').length,2);
 const qState=await quoteStore.read(),approvedQuote=quoteCommandResult(qState,founder,approve,quoteNow).quote;
 assert.equal(Object.keys(qState.checkoutQuotes).length,1);assert.equal(approvedQuote.amountPaise,6899700);assert.equal(qState.checkoutOrders,undefined);
 await assertFails(env.authenticatedContext('p1',{role:'partner'}).database().ref('v3Finance/checkoutQuotes/'+approvedQuote.id).once('value'));
 console.log('Database emulator: direct client access denied, concurrent reserve/refund/intake/quote integrity, cross-tenant access denied, explicit assignment and founder quote review required.');
}finally{await db.goOffline();await deleteApp(app);await env.cleanup()}
