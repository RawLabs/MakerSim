// Exercise the deployable artifact using only a static HTTP server.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve, extname, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import * as THREE from '../frontend/src/vendor/three.module.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = resolve(root,'frontend/dist-browser');
const {chromium} = await import(process.env.MAKERSIM_PLAYWRIGHT_MODULE || 'playwright');
const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.svg':'image/svg+xml'};
const server = createServer(async (req,res) => {
  const path = resolve(dist,'.' + new URL(req.url,'http://localhost').pathname.replace(/^\/$/,'/index.html'));
  try {
    assert.ok(path.startsWith(dist + sep));
    const bytes = await readFile(path);
    res.writeHead(200,{'Content-Type':mime[extname(path)] || 'application/octet-stream'}).end(bytes);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0,'127.0.0.1',done));
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({executablePath:process.env.MAKERSIM_CHROMIUM || '/usr/bin/chromium',
    args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  const page = await browser.newPage({viewport:{width:1440,height:1060}});
  const requests = [], errors = [];
  page.context().on('request', r=>requests.push([r.method(),r.url()]));
  page.on('pageerror',e=>errors.push(e.message));
  // Observe the actual worker transport without replacing the solver or the renderer.
  await page.addInitScript(()=>{
    window.sampleCount=0;
    window.Worker=class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message',({data})=>{
          if(data.error) console.error(data.error);
          if(data.result?.displacement) {
            window.sampleCount++;
            window.lastSample={result:data.result, payload:this.payload, heap:data.heapMiB};
          }
        });
      }
      postMessage(data,...rest) { this.payload=data.payload; super.postMessage(data,...rest); }
    };
  });
  page.on('console',m=>{if(m.type()==='error')console.error(m.text())});
  await page.goto(origin);
  await page.waitForFunction(()=>document.querySelector('#material').value==='generic-pla');
  const feedback=new URL(await page.getAttribute('#feedback','href'));
  assert.equal(feedback.origin+feedback.pathname,'https://github.com/RawLabs/MakerSim/issues/new');
  assert.match(feedback.searchParams.get('body'),/steps to reproduce/);
  assert.equal(await page.getAttribute('#feedback','target'),'_blank');
  const open = async name=>{
    await page.locator('#stl-file').setInputFiles(resolve(root,'backend/data',name));
    await page.waitForFunction(name=>document.querySelector('#file-name').textContent===name,name.split('/').pop());
  };
  await open('backpack-bracket.stl');
  async function paint(hold,load,extents) {
    for(const [id,point] of [['hold-tool',hold],['pull-tool',load]]) {
      await page.locator('#'+id).click();
      const canvas=page.locator('.viewport canvas');
      await canvas.scrollIntoViewIfNeeded();
      const rect=await canvas.boundingBox();
      const camera=new THREE.PerspectiveCamera(38,rect.width/rect.height,.01,10000);
      camera.up.set(0,0,1);
      const angle=Math.min(2*Math.atan(Math.tan(19*Math.PI/180)*camera.aspect),38*Math.PI/180);
      camera.position.set(.8,-1.65,1.05).normalize().multiplyScalar(Math.hypot(...extents)/2/Math.sin(angle/2)*1.22);
      camera.lookAt(0,0,0);camera.updateMatrixWorld();
      const hit=new THREE.Vector3(...point).project(camera);
      await page.mouse.click(rect.x+(1+hit.x)*rect.width/2,rect.y+(1-hit.y)*rect.height/2);
    }
  }
  async function compare(name) {
    const before=await page.evaluate(()=>window.sampleCount);
    await page.click('#simulate');
    await page.waitForFunction(n=>window.sampleCount>n,before,{timeout:60000});
    await page.locator('#result-panel').waitFor();
    const sample=await page.evaluate(()=>window.lastSample);
    const metrics=execFileSync(resolve(root,'.venv/bin/python'),['-c',`
import json,sys,numpy as np
from pathlib import Path
from backend.app import Model,run_solver
from backend.geometry import read_stl
from backend.schemas import SimulationRequest
from backend.materials import MATERIALS
s=json.load(sys.stdin)
req=SimulationRequest.model_validate(s["payload"])
mesh=read_stl((Path("backend/data")/sys.argv[1]).read_bytes())
native=run_solver(Model(mesh,0),req,MATERIALS[req.material_id])
result=s["result"]
for key in ("positions","surface_triangles","surface_quads"):
    np.testing.assert_array_equal(result[key],native[key])
for key in ("stress","displacement","max_displacement_mm","force_newtons"):
    np.testing.assert_allclose(result[key],native[key],rtol=1e-6,atol=1e-8)
print(result["mesh"]["elements"],result["max_displacement_mm"],s["heap"])
`,name],{cwd:root,input:JSON.stringify(sample),encoding:'utf8',env:{...process.env,OPENBLAS_NUM_THREADS:'1'}});
    console.log(name,sample.payload.material_id,sample.payload.magnitude,'elements/mm/heap MiB',metrics.trim());
  }
  await paint([-25.5,-8,0],[32.5,-6,-17],[79,16,50]);
  await page.fill('#force','5');
  // Cancel while the worker is queued/running and verify selection survives restart.
  await page.evaluate(()=>{
    const cancelDuringSolve = ({detail})=>{
      if (!detail.startsWith('Assembling')) return;
      window.removeEventListener('solver-progress',cancelDuringSolve);
      document.querySelector('#cancel-solver').click();
    };
    window.addEventListener('solver-progress',cancelDuringSolve);
    document.querySelector('#simulate').click();
  });
  await page.waitForFunction(()=>document.querySelector('#notice-text').textContent.includes('cancelled'));
  for(let i=0;i<8;i++) await compare('backpack-bracket.stl');
  await page.click('.switch-label');
  await page.selectOption('#movement-scale','10');
  assert.match(await page.textContent('#deformation-label'),/10×/);
  const rotate=page.locator('#rotate-toggle');
  for(const active of [true,false,true]){
    await rotate.click();
    assert.equal(await rotate.getAttribute('aria-pressed'),String(active));
    assert.equal(await rotate.evaluate(button=>button.classList.contains('selected')),active);
    assert.ok(await page.isChecked('#deformation'),'Rotating keeps the movement preview visible');
  }
  await page.click('#hold-tool');
  assert.equal(await rotate.getAttribute('aria-pressed'),'false');
  await rotate.click();
  assert.equal(await page.getAttribute('#orbit-tool','aria-pressed'),'true');
  assert.equal(await rotate.getAttribute('aria-pressed'),'true');
  await page.keyboard.press('Escape');
  assert.equal(await rotate.getAttribute('aria-pressed'),'false');
  const labels=()=>page.locator('#heat-labels span').allTextContents();
  const fixed=await labels();
  assert.equal(await page.inputValue('#colour-scale'),'fixed');
  await page.locator('details:has(#colour-scale) summary').click();
  await page.selectOption('#colour-scale','locked');
  const locked=await labels();
  assert.notDeepEqual(locked,fixed);
  await page.click('#show-original');
  assert.ok(await page.isVisible('#view-stress'));
  assert.ok(await page.locator('#heatmap-legend').isHidden());
  await page.click('#reset-solver');
  await page.fill('#force','50');
  await compare('backpack-bracket.stl');
  assert.deepEqual(await labels(),locked);
  assert.equal(await page.textContent('#stress-change'),'+900%');
  assert.equal(await page.textContent('#movement-change'),'+900%');
  await page.selectOption('#colour-scale','relative');
  assert.notDeepEqual(await labels(),locked);
  await page.selectOption('#colour-scale','fixed');
  assert.deepEqual(await labels(),fixed);
  await page.selectOption('#material','generic-petg');
  await compare('backpack-bracket.stl');
  assert.deepEqual(await labels(),fixed);
  assert.match(await page.textContent('#heat-material'),/^PETG · /);
  await open('calibration/beam-span-60.stl');
  await paint([-27,-9,0],[27,-8,3],[60,18,6]);
  await page.click('[data-direction=up]');
  await compare('calibration/beam-span-60.stl');
  await page.locator('#stl-file').setInputFiles({name:'large.stl',mimeType:'application/octet-stream',buffer:Buffer.from('invalid opaque data')});
  await page.waitForFunction(()=>document.querySelector('#notice-text').textContent.includes('Invalid STL header'));
  const oversized = Buffer.alloc(84 + 50 * 500001);
  oversized.writeUInt32LE(500001,80);
  await page.locator('#stl-file').setInputFiles({name:'dense.stl',mimeType:'application/octet-stream',buffer:oversized});
  await page.waitForFunction(()=>document.querySelector('#notice-text').textContent.includes('500,000'));
  await page.selectOption('#mesh-detail','fine');
  await compare('calibration/beam-span-60.stl');
  // Real dense binary STL; the accepted download must solve identically to the worker.
  const denseHook=execFileSync(resolve(root,'.venv/bin/python'),['-c',
    'from scripts.dense_hook_fixture import hook,write_binary_stl; import sys; sys.stdout.buffer.write(write_binary_stl(hook(499,100)))'],
    {cwd:root,maxBuffer:8*1024**2});
  await page.selectOption('#mesh-detail','standard');
  await page.locator('#stl-file').setInputFiles({name:'hook.stl',mimeType:'model/stl',buffer:denseHook});
  const dialog=page.locator('.mesh-review');
  await dialog.waitFor();
  assert.equal(await dialog.locator('[data-use]').isDisabled(),true);
  await dialog.locator(".mesh-settings summary").click();
  await dialog.locator('[data-target]').fill('25000');
  await dialog.locator('[data-generate]').click();
  await page.waitForFunction(()=>!document.querySelector('[data-use]').disabled,null,{timeout:90000});
  await dialog.locator('[data-before]').click();
  await dialog.locator('[data-wire]').check();
  await dialog.locator('[data-after]').click();
  const downloaded=page.waitForEvent('download');
  await dialog.locator('[data-download]').click();
  const download=await downloaded;
  assert.equal(download.suggestedFilename(),'hook-simplified.stl');
  const output=await download.path();
  const exported=await readFile(output);
  assert.ok(exported.readUInt32LE(80)<100000);
  await dialog.locator('[data-use]').click();
  await page.waitForFunction(()=>document.querySelector('#file-name').textContent==='hook.stl');
  await paint([30,0,0],[0,-30,0],[72,0,0]);
  await compare(output);
  await page.click('.switch-label');
  assert.ok(await page.locator('#deformation').isChecked());
  assert.equal(await page.locator('a[href="./gcode.html"]').count(),0);
  // Check the two layouts from the live UX review without automatic scrolling
  // hiding an offscreen entry point or a completed result.
  for(const [width,height] of [[1366,768],[390,844]]){
    await page.setViewportSize({width,height});
    await page.goto(origin);
    const inView=id=>page.locator('#'+id).evaluate(el=>{
      const rect=el.getBoundingClientRect();
      return rect.height>0 && rect.top>=0 && rect.bottom<=innerHeight;
    });
    assert.ok(await inView('viewer-upload') && await inView('load-example'));
    if(width===390){
      await page.click('#load-example');
      await page.waitForFunction(()=>!document.querySelector('#viewer-run').disabled);
      for(const id of ['hold-tool','pull-tool','orbit-tool','viewer-run'])assert.ok(await inView(id),id);
      await page.click('#viewer-run');
      await page.locator('#result-panel').waitFor();
      assert.ok(await inView('heatmap-legend') && await inView('result-movement'));
      assert.match(await page.textContent('#run-hint'),/Simulation complete/);
      await page.selectOption('#force-unit','lbf');
      await page.fill('#force','50');
      assert.match(await page.textContent('#run-hint'),/25 lb to 50 lb/);
    }
  }
  assert.deepEqual(errors,[]);
  assert.ok(requests.every(([method,url])=>method==='GET' && url.startsWith(origin+'/') && !url.includes('/api/')));
} finally { await browser?.close(); server.close(); }
