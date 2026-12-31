import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const base='4002247445dab2f1224b4c5f5de1fd4fdeae5079';
const read=p=>readFileSync(p,'utf8');
for(const page of ['index.html','admin.html','partner.html']){
 const old=execFileSync('git',['show',base+':'+page],{encoding:'utf8'}),now=read(page);
 const ids=s=>[...s.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]).sort();
 assert.deepEqual(ids(now).filter(x=>x!=='workspace-navigation'),ids(old),page+' DOM IDs');
 const targets=s=>[...s.matchAll(/data-target="([^"]+)"/g)].map(m=>m[1]);
 assert.deepEqual(targets(now),targets(old),page+' tab targets');
 const handlers=s=>[...s.matchAll(/\bon(?:click|change|submit|input)="([^"]+)"/g)].map(m=>m[0]).sort();
 assert.deepEqual(handlers(now),handlers(old),page+' inline handlers');
 assert.ok(now.includes('css/nexto-premium.css')&&now.includes('js/theme-init.js')&&now.includes('DM+Sans'));
 assert.ok(!now.includes('href="css/gemini-mesh.css"'));
 for(const m of now.matchAll(/(?:src|href)="((?:css|js)\/[^"]+)"/g))assert.ok(read(m[1]).length>0,m[1]);
}
for(const path of readdirSync('js').filter(p=>p.endsWith('.js'))){execFileSync(process.execPath,['--check','js/'+path]);if(!['shared.js','enhancements.js','theme-init.js','workspace.js','index.js','partner.js','digirise-nextgen.js'].includes(path))assert.equal(read('js/'+path),execFileSync('git',['show',base+':js/'+path],{encoding:'utf8'}),'unchanged '+path);}
assert.deepEqual(JSON.parse(read('database.rules.json')),{rules:{'.read':false,'.write':false}});
assert.deepEqual(JSON.parse(read('security/database.v3.candidate.rules.json')),JSON.parse(read('database.rules.json')));
execFileSync(process.execPath,['--check','service-worker.js']);
assert.ok(read('service-worker.js').includes('css/nexto-premium.css'));
assert.ok(read('css/nexto-premium.css').includes('prefers-reduced-motion'));
assert.ok(!read('js/shared.js').includes('setTimeout(seedDemoData'));assert.ok(!/targetHash = "[a-f0-9]{64}"/i.test(read('js/index.js')));console.log('Legacy DOM contracts, protected JS files retained; Firebase rules deny all client access; syntax passed.');
