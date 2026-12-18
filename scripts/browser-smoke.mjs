import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const moduleName=process.env.MAKERSIM_PLAYWRIGHT_MODULE||'playwright';
const { chromium }=await import(moduleName.startsWith('/')?pathToFileURL(moduleName).href:moduleName);
const transport=spawn(resolve(root,'.venv/bin/python'),['-m','scripts.qa_bridge'],{cwd:root,stdio:['pipe','pipe','pipe']});
let serial=0;const pending=new Map();
createInterface({input:transport.stdout}).on('line',line=>{
  const message=JSON.parse(line),pair=pending.get(message.id);pending.delete(message.id);
  if(message.error)pair.reject(new Error(message.error));else pair.resolve(message);
});
transport.stderr.on('data',chunk=>process.stderr.write(chunk));
const api=(request)=>new Promise((resolve,reject)=>{
  const id=++serial;pending.set(id,{resolve,reject});
  transport.stdin.write(JSON.stringify({id,method:request.method(),path:new URL(request.url()).pathname,headers:request.headers(),body:request.postDataBuffer()?.toString('base64')||''})+'\n');
});
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'};
const browser=await chromium.launch({executablePath:process.env.MAKERSIM_CHROMIUM||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader']});
const context=await browser.newContext({viewport:{width:1440,height:1060},deviceScaleFactor:1});
const page=await context.newPage();const errors=[];
const simulations=[];
let restoreLegacyPrintSettings=false;
page.on('pageerror',error=>errors.push(error.message));
await context.route('**/*',async route=>{
  const request=route.request(),pathname=new URL(request.url()).pathname;
  if(pathname.startsWith('/api/')) {
    const response=await api(request);
    if(pathname==='/api/simulate'&&response.status===200){
      const spec=request.postDataJSON(),result=JSON.parse(Buffer.from(response.body,'base64'));
      simulations.push({spec,result});
      if(restoreLegacyPrintSettings){
        // Feed the saved-session display envelope through the production result
        // handler. Older reports have neither of these two print assumptions.
        const print_settings={...spec.print_settings};
        delete print_settings.line_width_mm;delete print_settings.layer_height_mm;
        result.session_test={spec:{material_id:spec.material_id,print_settings},
          fixtures:spec.fixtures,load:spec.load,direction:spec.direction,unit:spec.unit};
        response.body=Buffer.from(JSON.stringify(result)).toString('base64');
        restoreLegacyPrintSettings=false;
      }
    }
    return route.fulfill({status:response.status,contentType:response.content_type,body:Buffer.from(response.body,'base64')});
  }
  const base=pathname.startsWith('/src/')?'frontend':'frontend/dist';
  const path=resolve(root,base,pathname==='/'?'index.html':'.'+decodeURIComponent(pathname));
  try {await route.fulfill({status:200,contentType:mime[extname(path)]||'application/octet-stream',body:await readFile(path)});}
  catch {await route.fulfill({status:404,body:'Not found'});}
});
const shots=resolve(process.env.MAKERSIM_QA_ARTIFACTS||resolve(root,'artifacts'));await mkdir(shots,{recursive:true});
// File-backed multipart bodies omit their file bytes from Playwright's route
// request data. Use bytes so the in-process API transport gets the whole STL.
const bracketUpload={name:'backpack-bracket.stl',mimeType:'model/stl',buffer:await readFile(resolve(root,'backend/data/backpack-bracket.stl'))};
try {
  await page.goto('https://makersim.local/');
  await page.waitForFunction(()=>document.querySelector('#material').value==='generic-pla');
  assert.equal(await page.locator('#simulate').isDisabled(),true);
  assert.equal(await page.locator('#part-card').isVisible(),false);
  assert.equal(await page.locator('#viewer-upload').isVisible(),true);
  await page.screenshot({path:resolve(shots,'workspace-empty.png'),fullPage:true});
  const initialChooser=page.waitForEvent('filechooser');
  await page.locator('#viewer-upload').click();
  await (await initialChooser).setFiles(bracketUpload);
  await page.locator('#file-summary').waitFor({state:'visible'});
  assert.equal(await page.locator('#file-name').innerText(),'backpack-bracket.stl');
  assert.equal(await page.locator('#part-card').isVisible(),true);
  assert.equal(await page.locator('#viewer-upload').isVisible(),false);
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#material').value==='generic-pla');
  await page.locator('#load-example').click();
  await page.waitForFunction(()=>!document.querySelector('#simulate').disabled);
  assert.equal(await page.locator('#file-name').innerText(),'backpack-bracket.stl');
  assert.equal(await page.locator('#part-card').isVisible(),true);
  assert.equal(await page.locator('#viewer-upload').isVisible(),false);
  await page.locator('.material-details summary').click();
  assert.equal(Number(await page.locator('#line-width').inputValue()),.45);
  assert.equal(Number(await page.locator('#layer-height').inputValue()),.2);
  for(const [id,invalid,valid] of [['line-width','0.09','0.6'],['layer-height','0.04','0.25']]){
    await page.locator(`#${id}`).fill(invalid);
    assert.equal(await page.locator('#simulate').isDisabled(),true,`${id} must enforce its minimum`);
    await page.locator(`#${id}`).fill('');
    assert.equal(await page.locator('#simulate').isDisabled(),true,`${id} must reject a blank value`);
    await page.locator(`#${id}`).fill(valid);
    assert.equal(await page.locator('#simulate').isDisabled(),false);
  }
  await page.locator('#force').fill('5');
  await page.locator('#simulate').click();
  await page.locator('#result-panel').waitFor({state:'visible',timeout:60000});
  assert.equal(simulations.at(-1).spec.print_settings.line_width_mm,.6);
  assert.equal(simulations.at(-1).spec.print_settings.layer_height_mm,.25);
  assert.equal(await page.locator('#heatmap-legend').isVisible(),true);
  await page.screenshot({path:resolve(shots,'workspace-heatmap.png'),fullPage:true});
  await page.locator('#show-original').click();
  assert.equal(await page.locator('#heatmap-legend').isVisible(),false);
  await page.locator('#show-heatmap').click();
  await page.locator('.switch-label').click();
  assert.equal(await page.locator('#deformation').isChecked(),true);
  assert.equal(await page.locator('#deformation-label').isVisible(),true);
  assert.equal(await page.locator('#movement-scale').inputValue(),'1');
  assert.match(await page.locator('#deformation-label').innerText(),/actual scale · 1×/);
  const readMovement=async()=>Number((await page.locator('#result-movement').innerText()).replace(/,/g,'').replace(' mm',''));
  const smallMovement=await readMovement();
  assert.ok(smallMovement>0);
  assert.equal(await page.locator('#result-force').innerText(),'5 lb');
  assert.equal(await page.locator('#force-unit').inputValue(),'lbf');
  const readStress=async()=>Number((await page.locator('#view-stress').innerText()).replace(/,/g,'').replace(' MPa',''));
  const smallStress=await readStress();
  assert.ok(smallStress>0);
  const fixedLegend=await page.locator('#heat-labels span').allTextContents();
  assert.deepEqual(fixedLegend,['0','0.01','0.05','0.2','1','5','20','50+']);
  assert.equal(await page.textContent('#heat-material'),'PLA · 22.24 N');
  await page.locator('#movement-scale').selectOption('0.01');
  assert.match(await page.locator('#deformation-label').innerText(),/reduced 0.01×/);
  assert.equal(await readMovement(),smallMovement,'Display scaling must not change the calculated movement');
  await page.locator('#movement-scale').selectOption('10');
  assert.match(await page.locator('#deformation-label').innerText(),/exaggerated 10×/);
  await page.screenshot({path:resolve(shots,'workspace-movement-5lb.png'),fullPage:true});
  await page.locator('.switch-label').click();
  assert.equal(await page.locator('#deformation').isChecked(),false);
  await page.locator('#force').fill('50');
  assert.equal(await page.locator('#result-panel').isVisible(),false);
  await page.locator('#simulate').click();
  await page.locator('#result-panel').waitFor({state:'visible',timeout:60000});
  assert.equal(await page.locator('#movement-scale').inputValue(),'10','The display scale stays fixed across load changes');
  const largeMovement=await readMovement();
  assert.equal(await page.locator('#result-force').innerText(),'50 lb');
  assert.ok(Math.abs(largeMovement/smallMovement-10)<.01,'50 lb must calculate ten times the movement of 5 lb');
  const largeStress=await readStress();
  assert.ok(Math.abs(largeStress/smallStress-10)<.01);
  assert.deepEqual(await page.locator('#heat-labels span').allTextContents(),fixedLegend);
  const barWidth=id=>page.locator('#'+id).evaluate(el=>parseFloat(el.style.width));
  assert.ok(Math.abs(await barWidth('previous-bar')-10)<.01);
  assert.equal(await barWidth('current-bar'),100);
  assert.equal(await page.textContent('#previous-setup'),'Before · PLA · 5 lb');
  assert.equal(await page.textContent('#current-setup'),'Now · PLA · 50 lb');
  await page.locator('.switch-label').click();
  assert.match(await page.locator('#deformation-label').innerText(),/exaggerated 10×/);
  await page.screenshot({path:resolve(shots,'workspace-movement-50lb.png'),fullPage:true});
  console.log(`Load comparison passed: 5 lb → ${smallMovement} mm; 50 lb → ${largeMovement} mm, both displayed at 10×.`);
  const standardMesh=await page.locator('#result-mesh').textContent();
  await page.locator('#mesh-detail').selectOption('fine');
  assert.equal(await page.locator('#result-panel').isVisible(),false);
  await page.locator('#simulate').click();
  await page.locator('#result-panel').waitFor({state:'visible',timeout:60000});
  const fineMesh=await page.locator('#result-mesh').textContent();
  assert.notEqual(fineMesh,standardMesh,'Fine must change the actual simulation mesh');
  assert.match(fineMesh,/enhanced brick elements/);
  const cellSizes=simulations.at(-1).result.mesh.cell_size_mm;
  assert.equal(cellSizes.length,3);
  assert.ok(fineMesh.includes(`${cellSizes.map(value=>value.toFixed(2)).join(' × ')} mm cells`));
  assert.ok(Math.max(...cellSizes)<Math.max(...simulations.at(-2).result.mesh.cell_size_mm));
  await page.screenshot({path:resolve(shots,'workspace-fine.png'),fullPage:true});
  await page.locator('#line-width').fill('0.45');
  assert.equal(await page.locator('#result-panel').isVisible(),false,'Line width changes invalidate the solved result');
  await page.locator('#simulate').click();
  await page.locator('#result-panel').waitFor({state:'visible',timeout:60000});
  await page.locator('#layer-height').fill('0.2');
  assert.equal(await page.locator('#result-panel').isVisible(),false,'Layer height changes invalidate the solved result');
  restoreLegacyPrintSettings=true;
  await page.locator('#simulate').click();
  await page.locator('#result-panel').waitFor({state:'visible',timeout:60000});
  assert.equal(Number(await page.locator('#line-width').inputValue()),.45,'Old saved tests restore the default line width');
  assert.equal(Number(await page.locator('#layer-height').inputValue()),.2,'Old saved tests restore the default layer height');
  assert.equal(await page.locator('#simulate').isDisabled(),false);
  await page.locator('.material-details summary').click();
  await page.locator('#mesh-detail').selectOption('standard');
  // Start the light-load comparison from a clean copy of the same part.
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#material').value==='generic-pla');
  await page.click('#load-example');
  await page.waitForFunction(()=>!document.querySelector('#simulate').disabled);
  await page.selectOption('#force-unit','N');
  for(const force of ['0.1','0.2']){
    await page.fill('#force',force);
    await page.click('#simulate');
    await page.locator('#result-panel').waitFor();
    assert.deepEqual(await page.locator('#heat-labels span').allTextContents(),fixedLegend);
    assert.equal(await page.textContent('#heat-material'),`PLA · ${force} N`);
    assert.equal(await page.isVisible('#previous-run'),force==='0.2');
    await page.locator('#viewport').screenshot({path:resolve(shots,`workspace-${force}N.png`)});
  }
  assert.ok(Math.abs(await barWidth('previous-bar')-50)<.01);
  assert.equal(await barWidth('current-bar'),100);
  await page.selectOption('#material','generic-petg');
  await page.click('#simulate');
  await page.locator('#result-panel').waitFor();
  assert.equal(await page.textContent('#previous-setup'),'Before · PLA · 0.2 N');
  assert.equal(await page.textContent('#current-setup'),'Now · PETG · 0.2 N');
  assert.ok(await barWidth('previous-bar')<await barWidth('current-bar'));
  await page.setViewportSize({width:390,height:844});
  await page.locator('#viewport').screenshot({path:resolve(shots,'workspace-compare-mobile.png')});
  await page.setViewportSize({width:1440,height:1060});
  await page.selectOption('#material','generic-pla');
  await page.locator('#clear-selection').click();
  assert.equal(await page.locator('#simulate').isDisabled(),true);

  // Exercise the actual painted-area and dragged-arrow UI. Project known
  // bracket coordinates using the documented automatic camera fit.
  const project=async point=>page.evaluate(async point=>{
    const THREE=await import('/src/vendor/three.module.js');
    const rect=document.querySelector('.viewport canvas').getBoundingClientRect();
    const radius=Math.sqrt(79**2+16**2+50**2)/2;
    const camera=new THREE.PerspectiveCamera(38,rect.width/rect.height,.01,10000);
    camera.up.set(0,0,1);
    const horizontal=2*Math.atan(Math.tan(THREE.MathUtils.degToRad(19))*camera.aspect);
    const angle=Math.min(horizontal,THREE.MathUtils.degToRad(38));
    camera.position.copy(new THREE.Vector3(.8,-1.65,1.05).normalize().multiplyScalar(radius/Math.sin(angle/2)*1.22));
    camera.lookAt(0,0,0);camera.updateMatrixWorld();
    const screen=new THREE.Vector3(...point).project(camera);
    return {x:rect.left+(screen.x+1)/2*rect.width,y:rect.top+(1-screen.y)/2*rect.height};
  },point);
  await page.locator('#hold-tool').click();
  const held=await project([-25.5,-8,0]);
  await page.mouse.move(held.x,held.y);await page.mouse.down();await page.mouse.move(held.x,held.y-14,{steps:6});await page.mouse.up();
  assert.match(await page.locator('#hold-count').innerText(),/hold/);
  assert.notEqual(await page.locator('#hold-count').innerText(),'No holds yet');
  await page.locator('#pull-tool').click();
  const pulled=await project([32.5,-6,-17]);
  await page.mouse.move(pulled.x,pulled.y);await page.mouse.down();await page.mouse.move(pulled.x+22,pulled.y+50,{steps:10});await page.mouse.up();
  assert.equal(await page.locator('#pull-count').innerText(),'Pull placed');
  assert.match(await page.locator('#direction-status').innerText(),/Custom/);
  await page.locator('[data-direction=down]').click();
  assert.equal(await page.locator('#simulate').isDisabled(),false);
  await page.locator('#force-unit').selectOption('kg');
  await page.locator('#force').fill('1');
  await page.locator('#simulate').click();
  await page.locator('#result-panel').waitFor({state:'visible',timeout:60000});
  assert.equal(await page.locator('#result-force').innerText(),'1 kg');
  await page.locator('#force-unit').selectOption('lbf');
  assert.equal(await page.locator('#result-panel').isVisible(),true,'Unit changes preserve the solved result.');
  assert.equal(await page.locator('#result-force').innerText(),'2.205 lb');
  assert.ok(Math.abs(Number(await page.locator('#force').inputValue())-9.80665/4.4482216152605)<1e-9);
  await page.locator('#undo-hold').click();
  assert.equal(await page.locator('#result-panel').isVisible(),false);
  await page.locator('#force-unit').selectOption('kg');
  await page.locator('#force').fill('1');
  assert.match(await page.locator('#force-equivalent').innerText(),/2.205 lb/);

  // Upload path, inch rescaling, help and narrow viewport layout.
  const chooser=page.waitForEvent('filechooser');
  await page.locator('#replace-file').click();
  await (await chooser).setFiles(bracketUpload);
  await page.waitForFunction(()=>document.querySelector('#busy-overlay').hidden);
  await page.waitForFunction(()=>document.querySelector('#hold-count').textContent==='No holds yet');
  assert.equal(await page.locator('#pull-count').innerText(),'No pull yet');
  assert.equal(await page.locator('#movement-scale').inputValue(),'1');
  await page.locator('#stl-unit').selectOption('inch');
  await page.waitForFunction(()=>document.querySelector('#file-dimensions').textContent.includes('2006.6'));
  await page.locator('#stl-unit').selectOption('mm');
  await page.waitForFunction(()=>document.querySelector('#file-dimensions').textContent.includes('79.0'));
  await page.locator('#help').click();assert.equal(await page.locator('#help-dialog').isVisible(),true);
  await page.keyboard.press('Escape');assert.equal(await page.locator('#help-dialog').isVisible(),false);
  if(process.env.MAKERSIM_DENSE_STL){
    await page.locator('#stl-file').setInputFiles({name:'dense-786432.stl',mimeType:'model/stl',buffer:await readFile(process.env.MAKERSIM_DENSE_STL)});
    await page.waitForFunction(()=>document.querySelector('#viewer-size').textContent.includes('786,432'),null,{timeout:60000});
    assert.equal(await page.locator('#notice').isVisible(),false);
    await page.screenshot({path:resolve(shots,'workspace-dense.png'),fullPage:true});
  }
  await page.setViewportSize({width:390,height:844});
  await page.locator('.material-details summary').click();
  const printInputs=await page.locator('.print-grid input').evaluateAll(inputs=>inputs.map(input=>{
    const {x,y,width}=input.getBoundingClientRect();return {x,y,width};
  }));
  assert.equal(printInputs.length,2);
  assert.ok(printInputs.every(input=>input.width>=80),'Print assumptions must remain usable on mobile');
  assert.equal(printInputs[0].y,printInputs[1].y,'Print assumption fields must share a readable row');
  await page.screenshot({path:resolve(shots,'workspace-mobile.png'),fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  assert.deepEqual(errors,[]);
  console.log('Browser workflow passed: sample + real solver, print assumptions, saved defaults, enhanced brick mesh, paint, drag, rerun, unit conversion, upload, reset, help, mobile.');
} catch(error) {
  console.error('Browser state:',await page.evaluate(()=>({
    notice:document.querySelector('#notice-text')?.textContent,
    busy:!document.querySelector('#busy-overlay')?.hidden,
    file:document.querySelector('#file-name')?.textContent,
  })),errors);
  await page.screenshot({path:resolve(shots,'workspace-error.png'),fullPage:true});
  throw error;
} finally {await browser.close();transport.stdin.end();transport.kill();}
