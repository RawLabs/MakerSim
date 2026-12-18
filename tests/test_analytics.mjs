import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import worker from '../deploy/analytics/worker.mjs';
import {usageCounters} from '../frontend/src/analytics.js';

const site='https://sim.example', collector='https://counter.example';
const requests=[];
const prefs=new Map();
const browser={
  location:{origin:site},navigator:{},
  localStorage:{getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v)},
  fetch:async(url,opts)=>{requests.push([url,opts]);throw Error('offline');},
};
for(const args of [[null,collector],[site,null],[site,'http://counter.example'],[site,'bad url'],['https://other.example',collector]]){
  usageCounters(...args,browser).count('opened');
}
for(const navigator of [{globalPrivacyControl:true},{doNotTrack:'1'}]){
  usageCounters(site,collector,{...browser,navigator}).count('opened');
}
const usage=usageCounters(site,collector,browser);
usage.count('personal.stl');
usage.count('__proto__');
assert.equal(requests.length,0);
usage.count('opened');
usage.count('reached_result');
usage.count('reached_result');
assert.equal(requests.length,2);
assert.deepEqual(requests[0],[collector+'/opened',{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',keepalive:true}]);
const checkbox={};
usage.bind({querySelector:()=>checkbox});
checkbox.checked=false;
checkbox.onchange();
usage.count('file_loaded');
usageCounters(site,collector,browser).count('opened');
assert.equal(requests.length,2);

// Keep the test compatible with Node 20. Exercise the actual Worker SQL
// using the Python standard library, without a Cloudflare account.
const tmp=mkdtempSync(join(tmpdir(),'makersim-usage-'));
process.on('exit',()=>rmSync(tmp,{recursive:true,force:true}));
function query(sql,...args){
  return JSON.parse(execFileSync('python3',['-c',`
import json,sqlite3,sys
with sqlite3.connect(sys.argv[1]) as db:
    db.row_factory=sqlite3.Row
    rows=db.execute(sys.argv[2],sys.argv[3:])
    print(json.dumps([dict(row) for row in rows]))
`,join(tmp,'usage.db'),sql,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
}
const DB={prepare(sql){
  return {bind:(...args)=>({run:()=>query(sql,...args)}),run:()=>query(sql),all:()=>({results:query(sql)})};
}};
const env={APP_ORIGIN:site,DB,REPORT_PASSWORD:'for-test-only'};
const post=(path,origin=site,body)=>worker.fetch(new Request(collector+'/'+path,{method:'POST',headers:{Origin:origin},body}),env);
for(const path of ['private.stl','__proto__','file_loaded?filename=foo','file_loaded/foo']){
  assert.equal((await post(path)).status,400);
}
assert.equal((await post('opened',site,'secret')).status,400);
assert.equal((await post('opened','https://other.example')).status,403);
assert.equal((await post('opened')).status,204);
assert.equal((await post('opened')).headers.get('Access-Control-Allow-Origin'),site);
assert.equal(query('SELECT total FROM counts')[0].total,2);
query("INSERT INTO counts VALUES(date('now','-7 days'),'opened',5),(date('now','-8 days'),'opened',9),(date('now','-15 days'),'opened',77)");
const get=auth=>worker.fetch(new Request(collector,{headers:{Authorization:'Basic '+btoa(auth)}}),env);
assert.equal((await get('maker:wrong')).status,401);
const report=await get('maker:for-test-only');
assert.equal(report.headers.get('Cache-Control'),'no-store');
assert.match(await report.text(),/Simulator opened<\/th><td>2<\/td><td>5<\/td><td>9<\/td>/);
