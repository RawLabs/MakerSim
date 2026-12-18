import './style.css';
import {usageCounters} from './analytics.js';
import { icon } from './icons.js';
import { PartViewer, stressRamp } from './viewer.js';
import * as nativeApi from './api.js';
import {pieceCatalog, renderPieces, selectedStl} from './pieces.js';
import {inspectStl} from './import-budget.js';
import * as browserApi from './browser-api.js';

const onDevice = import.meta.env.MODE === 'browser';
const usage=usageCounters(onDevice && import.meta.env.VITE_USAGE_SITE,import.meta.env.VITE_USAGE_COLLECTOR);
const { getMaterials, uploadModel, simulate } = onDevice ? browserApi : nativeApi;
import { changeLabel, formatQuantity, movementLabel, loadUnitFactors, loadDisplay, weightExplanation } from './result-display.js';
import { AgentWindow } from './agent-window.js';
import brandArtwork from '../../artifacts/MakerSimLogos.png';

const $=(id)=>document.getElementById(id);
const state={model:null,file:null,unit:null,materials:[],busy:false,result:null,viewportGeneration:0};
let maxStlBytes=onDevice ? browserApi.limits.stl_bytes : 64*1024*1024;
const loadUnitPreferenceKey='makersim.loadUnit';
const feedbackURL='https://github.com/RawLabs/MakerSim/issues/new?body='+encodeURIComponent(
  'What would you like to improve, or what went wrong?\n\n' +
  'For bugs, include the steps to reproduce, what you expected, what happened and your browser and device.\n\n' +
  'This report will be public. Please leave out private files and personal information.'
);
function savedLoadUnit(){
  try {const unit=localStorage.getItem(loadUnitPreferenceKey);return Object.hasOwn(loadUnitFactors,unit)?unit:null;}
  catch {return null;}
}
const escape=(text)=>String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

$('app').innerHTML=`
  <header class="topbar">
    <a class="brand" href="${onDevice ? './' : '/'}" aria-label="MakerSim home"><svg class="brand-mark" viewBox="79 742 161 153" aria-hidden="true" focusable="false"><image href="${brandArtwork}" width="1536" height="1024" /></svg><svg class="brand-wordmark" viewBox="96 508 675 80" aria-hidden="true" focusable="false"><image href="${brandArtwork}" width="1536" height="1024" /></svg><span class="version">PLAYGROUND</span></a>
    <div class="top-actions">
      <span class="local-status"><i></i><span id="workspace-status">Local workspace</span></span>
      <a id="feedback" class="quiet-button" href="${feedbackURL}" target="_blank" rel="noopener noreferrer" aria-label="Give feedback or report a bug on GitHub (public, opens in a new tab)" title="Give feedback or report a bug on GitHub (public)">${icon('feedback')} Feedback & bugs</a>
      <button id="help" class="quiet-button">${icon('help')} How it works</button>
    </div>
  </header>
  <main class="workspace">
    <div class="intro"><div><h1>Follow the force<span>.</span></h1><p>Hold a surface, apply a load and explore how your print moves.</p>
      <div id="start-actions"><div class="start-buttons"><button id="load-example" class="primary-light" aria-describedby="example-description">${icon('play')}Try the example</button><button id="viewer-upload" class="primary-light">${icon('upload')}Open my STL</button></div><small id="example-description" role="status">Backpack bracket with holds and load already set.</small></div></div></div>
    <aside class="trial-note" aria-label="Preview limits"><strong>Experimental design preview</strong><p>Explore load paths and design ideas. Results do not predict failure or establish safe working loads.</p><p id="upload-privacy">STLs are processed on this computer and kept temporarily in memory.</p><label id="usage-choice" hidden><input type="checkbox"> Share usage counts. Files, names and results stay on this device.</label></aside>
    <nav class="flow" aria-label="Simulation workflow">
      ${[['upload','Upload'],['print','Set print'],['hold','Hold here'],['pull','Pull here'],['run','Simulate']].map(([id,label],i)=>`<div class="flow-step ${i===0?'active':''}" id="step-${id}"><span class="flow-dot">${i+1}</span>${label}</div>${i<4?icon('arrow','flow-arrow'):''}`).join('')}
    </nav>
    <div class="workbench">
      <aside class="setup" aria-label="Part and load setup">
        <section class="card part-card" id="part-card" hidden>
          <div class="card-heading"><span class="step-number">01</span><h2>Your part</h2><span class="card-caption">STL</span></div>
          <div id="file-summary" class="file-summary" hidden><div class="file-icon">${icon('file')}</div><div><strong id="file-name"></strong><span id="file-dimensions"></span></div><button id="replace-file" class="icon-button" title="Replace STL" aria-label="Replace STL">${icon('upload')}</button></div>
          <div id="pieces" hidden></div>
          ${onDevice ? '<button type="button" id="simplify-stl">Simplify STL</button><button type="button" id="reset-solver">Reset solver memory</button>' : ''}<div class="unit-row"><label for="stl-unit">STL units</label><select id="stl-unit"><option value="mm">Millimetres</option><option value="inch">Inches</option></select></div>
        </section>
        <section class="card print-card">
          <div class="card-heading"><span class="step-number">02</span><h2>Your print</h2>${icon('layers','heading-icon')}</div>
          <label class="field-label" for="material">Filament</label>
          <select id="material" class="full-select"><option>Loading material library…</option></select>
          <div class="library-note"><i></i><span id="material-basis">MakerSim material library</span></div>
          <div class="print-numbers">
            <label>Walls<input id="walls" type="number" min="1" max="20" step="1" value="3" /></label>
            <label>Top layers<input id="top-layers" type="number" min="0" max="30" step="1" value="4" /></label>
            <label>Bottom layers<input id="bottom-layers" type="number" min="0" max="30" step="1" value="4" /></label>
          </div>
          <div class="slider-label"><label for="infill">Infill</label><output id="infill-value">20<span>%</span></output></div>
          <input id="infill" type="range" min="0" max="100" step="5" value="20" />
          <div class="orientation-row"><label for="orientation">Print orientation</label><select id="orientation"><option value="z">Layers stack along Z</option><option value="x">Layers stack along X</option><option value="y">Layers stack along Y</option></select></div>
          <details class="material-details"><summary>Material & print assumptions ${icon('info')}</summary><div id="material-source"></div><div class="print-numbers print-grid"><label>Line width · mm<input id="line-width" type="number" min="0.1" max="2" step="0.01" value="0.45" /></label><label>Layer height · mm<input id="layer-height" type="number" min="0.05" max="1" step="0.01" value="0.20" /></label></div><p>Match these to your slicer. Walls and solid layers are placed around the infill core. Balanced raster directions are assumed; infill stiffness is an upper-bound estimate.</p></details>
        </section>
        <section class="card contact-card">
          <div class="card-heading"><span class="step-number">03</span><h2>Hold & pull</h2></div>

          <p class="tool-description" id="tool-description">Upload a part to choose where to hold and pull.</p>
          <div class="slider-label"><label for="contact-size">Contact size <span class="muted">· new clicks</span></label><output id="contact-value">12<span> mm</span></output></div>
          <input id="contact-size" type="range" min="2" max="30" value="12" step="1" />
          <div class="selection-row"><span class="selection-chip"><i class="hold-dot"></i><span id="hold-count">No holds yet</span></span><span class="selection-chip"><i class="pull-dot"></i><span id="pull-count">No pull yet</span></span><button id="undo-hold" class="icon-button" aria-label="Undo last hold" title="Undo last hold" disabled>${icon('undo')}</button><button id="clear-selection" class="icon-button" aria-label="Clear held and pull areas" title="Clear selected areas" disabled>${icon('close')}</button></div>
        </section>
        <section class="card force-card">
          <div class="card-heading"><span class="step-number">04</span><h2>Add a little weight</h2></div>
          <div class="force-input"><input id="force" type="number" min="0.01" max="100000" step="any" value="25" aria-label="Load amount"/><select id="force-unit" aria-label="Load unit"><option value="lbf">Pounds (lb)</option><option value="kg">Kilograms (kg)</option><option value="stone">Stone</option><option value="N">Newtons (N)</option></select></div>
          <p class="force-equivalent" id="force-equivalent"></p>
          <div class="direction-label">Force direction <span id="direction-status">Down · −Z</span></div>
          <div class="direction-buttons" role="group" aria-label="Force direction">${[['down','Down'],['up','Up'],['left','−X'],['right','+X'],['forward','−Y'],['back','+Y']].map(([name,label])=>`<button data-direction="${name}" class="${name==='down'?'selected':''}">${label}</button>`).join('')}</div>
          <small class="force-hint">Or click the part and drag the arrow in any direction.</small>
        </section>
        <div class="run-area"><label class="field-label" for="mesh-detail">Simulation detail</label><select id="mesh-detail" class="full-select"><option value="standard">Standard · faster preview</option><option value="fine">Fine · smaller mesh cells</option></select><p class="force-hint">Fine resolves smaller features and takes longer. Actual cell size appears with the result.</p><button id="simulate" class="simulate-button" disabled>${icon('play')}<span>Simulate</span>${icon('arrow')}</button><p id="run-hint" role="status">Add a part, a hold and a pull to get started.</p></div>
      </aside>
      <section class="viewer-panel" aria-label="3D workspace">
        <div class="viewer-top"><div class="viewer-title">${icon('cube')}<span id="viewer-name">Your 3D workspace</span><span class="viewer-badge" id="viewer-badge">READY TO EXPLORE</span></div><button class="viewer-icon" id="fit-view" aria-label="Fit model in view" title="Fit view">${icon('expand')}</button></div>
        <div id="model-tools" hidden><div class="tool-buttons" role="group" aria-label="Select interaction tool"><button data-mode="hold" id="hold-tool" class="hold-tool" disabled>${icon('hand')}Hold here</button><button data-mode="pull" id="pull-tool" class="pull-tool" disabled>${icon('pull')}Pull here</button><button data-mode="orbit" id="orbit-tool" class="selected" aria-pressed="true">${icon('mouse')}Orbit</button></div><button id="viewer-run" class="simulate-button" disabled>Simulate</button></div>
        <div class="viewport" id="viewport">
          <input type="file" id="stl-file" accept=".stl" class="visually-hidden" />
          <div class="empty-view" id="empty-view"><div class="empty-cube">${icon('cube')}</div><h2>Drop an STL here</h2><small class="upload-limit"></small></div>
          <div class="canvas-tools" id="canvas-tools"><button id="grid-toggle" class="selected" aria-label="Toggle grid" title="Toggle grid">${icon('grid')}</button><button id="rotate-toggle" aria-pressed="false" aria-label="Auto rotation" title="Start auto rotation">${icon('rotate')}</button></div>
          <div id="interaction-tip" class="interaction-tip" hidden>${icon('hand')}<span></span></div>
          <div class="axes" aria-label="Model axes"><span class="axis-z">Z</span><span class="axis-y">Y</span><span class="axis-x">X</span><svg viewBox="0 0 70 70" aria-hidden="true"><path d="M35 39V9" stroke="#81a5ff"/><path d="M35 39 10 55" stroke="#68d6b1"/><path d="M35 39 61 54" stroke="#f39a8c"/></svg></div>
          <div id="busy-overlay" class="busy-overlay" hidden><span class="spinner"></span><strong id="busy-label">Following the force…</strong><span id="busy-detail">Meshing your part and solving the load.</span>${onDevice ? '<button type="button" id="cancel-solver">Cancel operation</button>' : ''}</div>
          <div id="drag-overlay" class="drag-overlay" hidden>${icon('upload')}Drop your STL here</div>
          <div id="viewport-results" hidden>
            <div class="viewport-metrics" aria-live="polite">
              <div class="metric-row" id="load-row"><span>Test load</span><b id="view-force"></b></div>
              <div class="metric-row" id="comparison-heading" hidden><strong>Max movement</strong><small id="movement-change"></small></div>
              <div id="previous-run" hidden>
                <div class="metric-row"><span id="previous-setup"></span><b id="previous-movement"></b></div>
                <div class="movement-bar" aria-hidden="true"><i id="previous-bar"></i></div>
              </div>
              <div class="metric-row"><span id="current-setup">Max movement</span><b id="view-movement"></b></div>
              <div class="movement-bar" id="current-track" aria-hidden="true" hidden><i id="current-bar"></i></div>
              <div class="metric-row"><span>Peak stress</span><b id="view-stress"></b><small id="stress-change"></small></div>
            </div>
            <div id="heatmap-legend" class="heatmap-legend">
              <div class="heat-context"><strong id="heat-material"></strong><span id="scale-mode"></span></div>
              <div class="heat-direction"><strong>Less stress</strong><span>MPa (N/mm²)</span><strong>More stress</strong></div>
              <div class="heat-gradient" style="background:linear-gradient(90deg,${stressRamp.map(stop=>stop.color).join(',')})"></div>
              <div class="heat-labels" id="heat-labels"></div>
              <div class="heat-note">Colours can’t tell you if the part will break.</div>
            </div>
          </div>
          <div id="deformation-label" class="deformation-label" hidden>Movement exaggerated for visibility</div>
        </div>
        <div class="viewer-bottom"><span>${icon('mouse')}<span id="mouse-hint">Drag to orbit · scroll to zoom · right-drag to pan</span></span><span id="viewer-size">STL → a little insight</span></div>
        <div class="result-panel" id="result-panel" hidden>
          <div class="result-heading"><span class="result-icon">${icon('spark')}</span><div><h3>Simulation result</h3><p>Warmer colours show more stress. Check movement to see how much the part flexes.</p></div><span class="result-complete">${icon('check')} Solved</span></div>
          <dl class="result-metrics"><div><dt>Test load</dt><dd id="result-force"></dd></div><div><dt>Calculated max movement</dt><dd id="result-movement"></dd></div><div><dt>Peak surface stress</dt><dd id="result-stress"></dd></div></dl>
          <div class="result-controls"><div class="result-tabs" role="group" aria-label="Model display"><button id="show-heatmap" class="selected">Stress heatmap</button><button id="show-original">Original part</button></div><label class="switch-label"><input id="deformation" type="checkbox"/><span class="switch"></span>Show movement</label></div>
          <div class="movement-controls"><label for="movement-scale">Movement scale</label><select id="movement-scale"><option value="0.001">0.001× · reduced</option><option value="0.01">0.01× · reduced</option><option value="0.1">0.1× · reduced</option><option value="1" selected>1× · actual scale</option><option value="10">10× · exaggerated</option><option value="100">100× · exaggerated</option><option value="1000">1,000× · exaggerated</option><option value="10000">10,000× · exaggerated</option></select><span>Kept between runs so you can compare loads.</span></div>
          <div class="result-note">${icon('info')}<p>Look for concentrated colour around necks, holes and inside corners. Compare mesh detail and match your print and contact settings before interpreting movement or stress.</p></div>
          <details class="result-details"><summary>About this preview</summary>
            <div class="movement-controls"><label for="colour-scale">Colour scale</label>
              <select id="colour-scale">
                <option value="fixed">Fixed across all tests</option>
                <option value="relative">Fit each test</option>
                <option value="locked">Fit once and keep this range</option>
              </select>
            </div>
            <p>The load is the total pull in newtons (N). Each spot on the map shows stress in N/mm² (MPa). The fixed scale uses the same colours for every load and filament. Different filaments can show similar stress and still bend by different amounts.</p>
            <p>To see small differences, fit the colours to the current test. Red then starts at the 98th percentile of surface stress. Fitting each test can make different loads look alike.</p>
            <p id="result-mesh"></p><ul id="result-notes"></ul>
          </details>
        </div>
      </section>
    </div>
    <footer><span>Approximate structural exploration · no failure predictions</span></footer>
  </main>
  <div id="notice" class="notice" role="status" aria-live="polite" hidden><span id="notice-text"></span><button id="close-notice" class="icon-button" aria-label="Dismiss message">${icon('close')}</button></div>
  <dialog id="help-dialog"><button id="close-help" class="dialog-close icon-button" aria-label="Close help">${icon('close')}</button><span class="eyebrow">WELCOME TO MAKERSIM</span><h2>A quick question for your part.</h2><p>See approximately where a force travels, then use that insight to improve your next print.</p>
    <ol><li><strong>Upload</strong> a closed STL. Check its millimetre or inch units.</li>
      <li><strong>Set print</strong> with your filament, walls, layers and infill.</li>
      <li><strong>Hold here</strong> by clicking or painting mounted surfaces. Use Orbit to reach the other side.</li>
      <li><strong>Pull here</strong> by clicking a surface and dragging an arrow. The pull spreads over a small contact patch.</li>
      <li><strong>Add weight & simulate.</strong> Warmer colours show more stress. Change the weight or filament and simulate again to compare colours and movement on the same scale.</li>
    </ol>
    <p class="help-note">This quick preview uses approximate print properties. It can’t tell you whether the part will break, split between layers or carry a load safely.</p>
    <a class="quiet-button" href="${feedbackURL}" target="_blank" rel="noopener noreferrer">Give feedback or report a bug on GitHub (public) ↗</a>
    <button id="help-done" class="primary-light">Let's explore ${icon('arrow')}</button>
  </dialog>
`;

usage.bind($('usage-choice'));
usage.count('opened');
$('help').addEventListener('click',()=>usage.count('help'));
let viewer, agentWindow;
try {
  viewer=new PartViewer($('viewport'),{
    edit:()=>invalidate(),
    selection:()=>updateSelections(),
    direction:()=>{invalidate();updateDirection(null);},
  });
} catch(error) {
  usage.count('viewer_failed');
  showNotice('The 3D viewer needs WebGL. Try a browser with hardware acceleration enabled.');
  $('viewer-upload').disabled=true;$('load-example').disabled=true;
}

function showNotice(message) {$('notice-text').textContent=message;$('notice').hidden=false;}
$('close-notice').onclick=()=>$('notice').hidden=true;

function setBusy(busy,label='Following the force…') {
  state.busy=busy;viewer?.setBusy(busy);$('busy-overlay').hidden=!busy;$('busy-label').textContent=label;
  $('busy-detail').textContent=label.startsWith('Bringing')?'Reading and centering the STL.':'Meshing your part and solving the load.';
  document.querySelectorAll('.setup input,.setup select,.setup button').forEach(el=>el.disabled=busy);
  document.querySelectorAll('.canvas-tools button,#fit-view,#viewer-upload,#load-example,#stl-file,.result-controls button,.result-controls input,#movement-scale,#colour-scale').forEach(el=>el.disabled=busy);
  $('example-description').textContent=busy?'Opening your part…':'Backpack bracket with holds and load already set.';
  if(busy)document.querySelectorAll('#model-tools button').forEach(el=>el.disabled=true);
  if(!busy){
    const checked=document.querySelectorAll('#pieces input:checked');
    if(checked.length===1)checked[0].disabled=true;
    $('material').disabled=!state.materials.length;updateSelections();}
  if(!busy)window.dispatchEvent(new Event('makersim-idle'));
}

function invalidate() {
  if(!state.result)return;
  state.result=null;viewer.clearResult();$('result-panel').hidden=true;$('viewport-results').hidden=true;
  $('deformation-label').hidden=true;$('deformation').checked=false;$('viewer-badge').textContent='READY TO EXPLORE';
  $('step-run').classList.remove('done');$('step-run').classList.add('active');
}

function clearViewport() {
  state.viewportGeneration++;state.catalog=null;state.solverFile=null;state.model=null;state.file=null;state.unit=null;state.result=null;
  viewer?.clearFile();
  state.lastRun=null;$('start-actions').hidden=false;$('model-tools').hidden=true;
  $('empty-view').hidden=false;$('file-summary').hidden=true;$('part-card').hidden=true;
  $('file-name').textContent='';$('file-dimensions').textContent='';$('viewer-name').textContent='Your part';$('viewer-size').textContent='';
  $('result-panel').hidden=true;$('viewport-results').hidden=true;$('deformation-label').hidden=true;
  $('deformation').checked=false;$('movement-scale').value='1';$('viewer-badge').textContent='WAITING FOR A PART';$('stl-file').value='';
  $('notice').hidden=true;updateDirection('down');setMode('orbit');updateSelections();
  if(state.busy){$('busy-label').textContent='Opening this design session…';$('busy-detail').textContent='Waiting for the previous preview to finish.';}
}

function settingsValid() {return ['walls','top-layers','bottom-layers','line-width','layer-height','force'].every(id=>$(id).checkValidity()&&$(id).value.trim()!=='') && !!state.materials.find(m=>m.id===$('material').value)?.supported;}

function updateSelections() {
  if(!viewer)return;
  const count=viewer.fixtures.length,load=!!viewer.load,model=!!state.model;
  if(!state.busy && state.source==='file' && count && load && !state.setupCounted){
    state.setupCounted=true;
    usage.count('setup_ready');
  }
  $('hold-count').textContent=count?`${count} hold${count===1?'':'s'}`:'No holds yet';
  $('pull-count').textContent=load?'Pull placed':'No pull yet';
  $('undo-hold').disabled=state.busy||!count;$('clear-selection').disabled=state.busy||(!count&&!load);
  $('hold-tool').disabled=$('pull-tool').disabled=state.busy||!model;
  $('simulate').disabled=state.busy||!model||!count||!load||!settingsValid()||!state.model.simulation_ready;
  $('orbit-tool').disabled=state.busy||!model;
  $('viewer-run').disabled=$('simulate').disabled;
  let hint='Ready to simulate.';
  const unit=$('force-unit').value, force=Number($('force').value)*loadUnitFactors[unit];
  if(state.busy)hint='Processing your part…';
  else if(!model)hint='Open a part or try the example to get started.';
  else if(!state.model.simulation_ready)hint=state.model.notes[0];
  else if(!count)hint='Choose Hold here beside the model and paint a mounted surface.';
  else if(!load)hint='Choose Pull here and place a force on the part.';
  else if(!settingsValid())hint='Enter valid print settings and a positive force.';
  else if(state.result)hint='Simulation complete. Explore the heatmap and movement.';
  else if(state.lastRun){
    const previous=loadDisplay(state.lastRun.force,unit).label, current=loadDisplay(force,unit).label;
    hint=previous===current?'Setup changed. Simulate again to update the heatmap.':`Load changed from ${previous} to ${current}. Simulate again to update the heatmap.`;
  }
  $('run-hint').textContent=hint;
  const done=[model,model,count>0,load,!!state.result];
  ['upload','print','hold','pull','run'].forEach((name,i)=>{
    $(`step-${name}`).classList.toggle('done',!!done[i]);
    $(`step-${name}`).classList.toggle('active',!done[i]&&(i===0||done[i-1]));
  });
}

function setMode(mode) {
  if(!viewer||state.busy||(!state.model&&mode!=='orbit'))return;
  viewer.setDeformation(false);viewer.setMode(mode);$('deformation').checked=false;$('deformation-label').hidden=true;
  document.querySelectorAll('[data-mode]').forEach(b=>{b.classList.toggle('selected',b.dataset.mode===mode);b.setAttribute('aria-pressed',String(b.dataset.mode===mode));});
  $('orbit-tool').classList.toggle('selected',mode==='orbit');
  const message={orbit:'Orbit to find the right spot. Then choose a hold or pull.',hold:'Click or paint the surfaces that are held still.',pull:'Click a surface, then drag to point the force arrow.'}[mode];
  $('tool-description').textContent=message;$('interaction-tip').hidden=mode==='orbit';
  $('interaction-tip').innerHTML=icon(mode==='hold'?'hand':'pull')+`<span>${message}</span>`;
  $('mouse-hint').textContent=mode==='orbit'?'Drag to orbit · scroll to zoom · right-drag to pan':mode==='hold'?'Click or drag to paint · choose Orbit to rotate':'Click and drag an arrow · direction presets below';
  updateRotationButton();
}

function updateRotationButton() {
  const button=$('rotate-toggle'), rotating=viewer.controls.autoRotate;
  button.classList.toggle('selected',rotating);
  button.setAttribute('aria-pressed',String(rotating));
  button.title=rotating?'Stop auto rotation':'Start auto rotation';
}

async function loadFile(file,example=false,sessionPreview=false,{obsolete=()=>false,signal,review=false,catalog=file===state.file?state.catalog:null}={}) {
  if(!viewer||state.busy)return false;
  const fresh=!!file && !example && !sessionPreview && !catalog && file!==state.file;
  if(fresh)usage.count('file_selected');
  const importFailed=()=>{if(fresh)usage.count(state.cancelled?'file_cancelled':'file_failed');else if(example)usage.count('example_failed');};
  state.cancelled=false;
  if(!file||!file.name.toLowerCase().endsWith('.stl')){importFailed();showNotice('Choose an STL file to bring your part in.');return;}
  if(file.size>maxStlBytes){importFailed();showNotice(`This STL is over ${Math.round(maxStlBytes/1024/1024)} MB. Use a binary STL or export at a lower detail level.`);return;}
  if(!sessionPreview){
    try {await agentWindow?.beforePartChange();} catch(error){showNotice(error.message);return false;}
  }
  if(state.busy||obsolete())return false;
  const generation=++state.viewportGeneration,unit=$('stl-unit').value;
  const outdated=()=>obsolete()||generation!==state.viewportGeneration;
  setBusy(true,'Bringing your part in…');$('notice').hidden=true;
  try {
    if(catalog && file===catalog.source)file=await selectedStl(catalog);
    if(outdated())return false;
    let solverFile=file, displayFile=file, originalTriangles, metadata;
    if(onDevice){
      const plan=await inspectStl(file,state.model?.originalTriangles||0);
      originalTriangles=plan.triangles;
      if(!review && plan.direct && plan.triangles>50000){
        // Reduction requires a single solid. Let assemblies open at full
        // resolution so the user can isolate a piece before simplifying it.
        metadata=await uploadModel(file,unit,signal);
      }
      if(review || !plan.direct || (metadata && !metadata.pieces)){
        metadata=null;browserApi.resetSolver();
        const {reviewMesh}=await import('./mesh-review.js');
        const choice=await reviewMesh(file,unit,plan);
        if(!choice){if(fresh)usage.count('file_cancelled');if(state.unit)$('stl-unit').value=state.unit;return false;}
        solverFile=choice.solver;displayFile=choice.display;
      }
    }
    metadata??=await uploadModel(solverFile,unit,signal);
    metadata.originalTriangles=originalTriangles;
    if(outdated())return false;
    const buffer=await displayFile.arrayBuffer();
    if(outdated())return false;
    const contacts = review && file===state.file && state.unit===unit
      ? {fixtures:viewer.fixtures,load:viewer.load,direction:viewer.direction} : null;
    await viewer.setFile(buffer,unit,metadata.source_center_mm);
    if(contacts){Object.assign(viewer,contacts);viewer.redrawMarkers();viewer.recolor();}
    if(outdated())return false;
    if(fresh || example){
      state.source=example?'example':'file';
      state.setupCounted=false;
      state.solved=false;
      usage.count(example?'example_loaded':'file_loaded');
      if(fresh)usage.count('used_own_file');
      if(fresh && !metadata.simulation_ready)usage.count('file_blocked');
    }
    if(catalog && catalog!==state.catalog)usage.count('pieces_changed');
    if(solverFile!==file)usage.count('simplified');
    state.model=metadata;state.file=file;state.solverFile=solverFile;state.unit=unit;state.result=null;
    state.catalog=catalog??pieceCatalog(file,metadata,unit);
    renderPieces($('pieces'),state.catalog,unit,next=>loadFile(next.source,false,false,{catalog:next}));
    if(onDevice)$('simplify-stl').hidden=!!metadata.pieces;
    state.lastRun=null;$('start-actions').hidden=true;$('model-tools').hidden=false;
    $('empty-view').hidden=true;$('file-summary').hidden=false;$('part-card').hidden=false;
    $('file-name').textContent=file.name;$('viewer-name').textContent=file.name;
    const dimensions=metadata.dimensions_mm.map(n=>n.toFixed(1)).join(' × ');
    $('file-dimensions').textContent=`${dimensions} mm`;$('viewer-size').textContent=solverFile===file ? `${metadata.triangles.toLocaleString()} triangles · mm` : `${originalTriangles.toLocaleString()} original · ${metadata.triangles.toLocaleString()} solver triangles`;
    $('contact-size').max=String(Math.min(2000,Math.max(4,Math.round(Math.max(...metadata.dimensions_mm)/2))));
    $('contact-size').min=String(Math.max(1,Math.round(Math.max(...metadata.dimensions_mm)/100)));
    $('contact-size').value=String(Math.max(2,Math.round(Math.max(...metadata.dimensions_mm)*.15)));
    updateRadius();$('result-panel').hidden=true;$('viewport-results').hidden=true;$('deformation-label').hidden=true;
    $('deformation').checked=false;$('movement-scale').value='1';$('viewer-badge').textContent='READY TO EXPLORE';setMode('orbit');
    if(example){viewer.setExampleSelections();setDisplayedLoad(25*loadUnitFactors.lbf,savedLoadUnit()||'lbf');updateForce();updateDirection('down');}
    if(!sessionPreview && matchMedia('(max-width:760px)').matches)$('model-tools').scrollIntoView({block:'start'});
    if(metadata.notes.length)showNotice(metadata.notes.join(' '));
    return true;
  } catch(error){if(!outdated()){importFailed();if(state.unit)$('stl-unit').value=state.unit;showNotice(error.message||'The STL could not be loaded.');}return false;}
  finally {setBusy(false);setMode('orbit');$('stl-file').value='';}
}

$('stl-file').addEventListener('change',e=>loadFile(e.target.files[0]));
['replace-file','viewer-upload'].forEach(id=>$(id).onclick=()=>$('stl-file').click());
$('stl-unit').onchange=()=>{if(state.file)loadFile(state.file);};
$('mesh-detail').onchange=()=>{invalidate();updateSelections();};
$('load-example').onclick=async()=>{
  if(state.busy)return;
  const generation=state.viewportGeneration;
  try {const response=await fetch(onDevice ? browserApi.exampleURL : '/api/example');if(!response.ok)throw new Error('The example could not be loaded.');const data=await response.blob();if(state.busy||generation!==state.viewportGeneration)return;$('stl-unit').value='mm';await loadFile(new File([data],'backpack-bracket.stl'),true);}
  catch(error){usage.count('example_failed');showNotice(error.message);}
};
let dragDepth=0;
for(const zone of [$('part-card'),$('viewport')]) {
  zone.addEventListener('dragenter',e=>{e.preventDefault();dragDepth++;if(!state.busy)$('drag-overlay').hidden=false;});
  zone.addEventListener('dragover',e=>{e.preventDefault();e.dataTransfer.dropEffect='copy';});
  zone.addEventListener('dragleave',()=>{dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)$('drag-overlay').hidden=true;});
  zone.addEventListener('drop',e=>{e.preventDefault();dragDepth=0;$('drag-overlay').hidden=true;loadFile(e.dataTransfer.files[0]);});
}
// Keep dropped files from navigating away from the workspace.
window.addEventListener('dragover',e=>e.preventDefault());window.addEventListener('drop',e=>e.preventDefault());

document.querySelectorAll('[data-mode]').forEach(button=>button.onclick=()=>setMode(button.dataset.mode));
$('viewer-run').onclick=()=>$('simulate').click();
$('fit-view').onclick=()=>viewer?.fit();
$('grid-toggle').onclick=()=>{if(viewer){viewer.grid.visible=!viewer.grid.visible;$('grid-toggle').classList.toggle('selected',viewer.grid.visible);}};
$('rotate-toggle').onclick=()=>{
  if(!viewer||state.busy)return;
  if(viewer.mode!=='orbit')setMode('orbit');
  viewer.controls.autoRotate=!viewer.controls.autoRotate;
  updateRotationButton();
};
$('undo-hold').onclick=()=>{invalidate();viewer.undoHold();};
$('clear-selection').onclick=()=>{invalidate();viewer.clearSelections();};
function updateRadius(){const diameter=Number($('contact-size').value);$('contact-value').innerHTML=`${diameter}<span> mm</span>`;viewer?.setRadius(diameter/2);}
$('contact-size').oninput=updateRadius;
function setDisplayedLoad(forceNewtons,unit){
  const display=loadDisplay(forceNewtons,unit);
  $('force-unit').value=display.unit;$('force').value=Number(display.magnitude.toPrecision(12));displayedLoadUnit=display.unit;
}
function updateForce(){
  const unit=$('force-unit').value;
  $('force-equivalent').textContent=weightExplanation(Number($('force').value)*loadUnitFactors[unit],unit);
}
$('force').addEventListener('input',()=>{invalidate();updateForce();updateSelections();});
let displayedLoadUnit=savedLoadUnit()||'lbf';
setDisplayedLoad(25*loadUnitFactors.lbf,displayedLoadUnit);
$('force-unit').addEventListener('change',()=>{
  // Changing display units preserves the physical load and the solved result.
  const unit=$('force-unit').value;
  const forceNewtons=state.result?.force_newtons??Number($('force').value)*loadUnitFactors[displayedLoadUnit];
  setDisplayedLoad(forceNewtons,unit);displayedLoadUnit=unit;
  try {localStorage.setItem(loadUnitPreferenceKey,unit);} catch { /* Unit choice still works. */ }
  updateForce();updateSelections();
  if(state.result)updateComparison();
});
['walls','top-layers','bottom-layers','line-width','layer-height','infill','orientation','material'].forEach(id=>$(id).addEventListener('input',()=>{invalidate();$('infill-value').innerHTML=`${$('infill').value}<span>%</span>`;updateMaterial();updateSelections();}));

function updateMaterial() {
  const material=state.materials.find(m=>m.id===$('material').value);if(!material)return;
  $('material-basis').textContent=material.basis==='representative_baseline'?'Representative FDM baseline':'MakerSim archived material data';
  const provenance=material.provenance;
  $('material-source').innerHTML=`<p>${escape(provenance?.source||'Mechanical stiffness is not available for this entry.')}${provenance?.url?` · <a href="${escape(provenance.url)}" target="_blank" rel="noreferrer">Source</a>`:''}</p>${provenance?`<p>${provenance.E_z==='assumed_ratio'?'Z stiffness uses an assumed layer-direction ratio.':'XY and Z stiffness are stored separately.'} Archived values have not been reverified against current datasheets.</p>`:''}`;
}

const directions={down:[0,0,-1],up:[0,0,1],left:[-1,0,0],right:[1,0,0],forward:[0,-1,0],back:[0,1,0]};
const directionLabels={down:'Down · −Z',up:'Up · +Z',left:'Left · −X',right:'Right · +X',forward:'Forward · −Y',back:'Back · +Y'};
function updateDirection(name){$('direction-status').textContent=name?directionLabels[name]:'Custom · dragged arrow';document.querySelectorAll('[data-direction]').forEach(b=>{b.classList.toggle('selected',b.dataset.direction===name);b.setAttribute('aria-pressed',String(b.dataset.direction===name));});}
document.querySelectorAll('[data-direction]').forEach(button=>button.onclick=()=>{if(state.busy)return;invalidate();viewer?.setDirection(directions[button.dataset.direction]);updateDirection(button.dataset.direction);});

$('simulate').onclick=async()=>{
  if($('simulate').disabled)return;
  const generation=state.viewportGeneration;
  const source=state.source;
  state.cancelled=false;
  usage.count(source+'_started');
  setBusy(true);$('notice').hidden=true;
  try {
    const result=await simulate({
      model_id:state.model.model_id,material_id:$('material').value,
      mesh_detail:$('mesh-detail').value,bond_pieces:!!state.model.pieces,
      print_settings:{walls:Number($('walls').value),top_layers:Number($('top-layers').value),bottom_layers:Number($('bottom-layers').value),infill:Number($('infill').value),orientation:$('orientation').value,line_width_mm:Number($('line-width').value),layer_height_mm:Number($('layer-height').value)},
      fixtures:viewer.fixtures,load:viewer.load,direction:viewer.direction,
      magnitude:Number($('force').value),unit:$('force-unit').value,
    },state.solverFile,state.unit);
    if(generation===state.viewportGeneration){
      showSimulationResult(result);
      usage.count(source+'_solved');
      if(source==='file')usage.count('reached_result');
      if(source==='file' && state.solved)usage.count('file_retested');
      state.solved=true;
      if(state.model.pieces)usage.count('assembly_solved');
      if($('mesh-detail').value==='fine')usage.count('fine_solved');
      if(matchMedia('(max-width:760px)').matches)$('viewport').scrollIntoView({block:'start'});
    }
    setBusy(false);setMode('orbit');
  } catch(error){
    usage.count(source+(state.cancelled?'_cancelled_run':'_failed_run'));
    if(generation===state.viewportGeneration)showNotice(error.message||'The simulation could not finish.');
    setBusy(false);
  }
};

function showSimulationResult(result) {
    if(result.session_test){
      const {spec,fixtures,load,direction}=result.session_test;
      viewer.fixtures=fixtures;viewer.load=load;viewer.direction=direction;viewer.redrawMarkers();
      $('material').value=spec.material_id;
      for(const [key,id] of [['walls','walls'],['top_layers','top-layers'],['bottom_layers','bottom-layers'],['infill','infill'],['orientation','orientation']])$(id).value=spec.print_settings[key];
      $('line-width').value=spec.print_settings.line_width_mm??0.45;$('layer-height').value=spec.print_settings.layer_height_mm??0.20;
      const unit=savedLoadUnit()||(result.session_test.unit!=='N'&&Object.hasOwn(loadUnitFactors,result.session_test.unit)?result.session_test.unit:$('force-unit').value);
      setDisplayedLoad(result.force_newtons,unit);displayedLoadUnit=unit;updateForce();updateDirection(null);updateMaterial();
      $('infill-value').innerHTML=`${$('infill').value}<span>%</span>`;
    }
    viewer.setResult(result);state.result=result;
    $('result-panel').hidden=false;$('viewport-results').hidden=false;$('heatmap-legend').hidden=false;$('viewer-badge').textContent='LOAD PATH PREVIEW';
    $('show-heatmap').classList.add('selected');$('show-original').classList.remove('selected');
    const movement=result.max_displacement_mm;
    const stress=result.stress.reduce((peak,value)=>Math.max(peak,value),0);
    state.previousRun=state.lastRun;
    const material=state.materials.find(m=>m.id===$('material').value);
    state.lastRun={force:result.force_newtons,movement,stress,material:material?.name};
    $('view-movement').textContent=$('result-movement').textContent=`${formatQuantity(movement)} mm`;
    $('view-stress').textContent=$('result-stress').textContent=`${formatQuantity(stress)} MPa`;
    updateComparison();
    updateLegend();
    $('result-mesh').textContent=`${result.mesh.elements.toLocaleString()} ${result.mesh.element_type==='hexa8_wilson9'?'enhanced brick elements':'linear tetrahedra'} · ${(result.mesh.cell_size_mm||[result.mesh.cell_mm]).map(v=>v.toFixed(2)).join(' × ')} mm cells. Loads are distributed across a contact patch.`;
    $('result-notes').innerHTML=result.notes.map(note=>`<li>${escape(note)}</li>`).join('');
    updateSelections();
}

function updateComparison(){
  const {lastRun:current,previousRun:previous}=state;
  const load=run=>loadDisplay(run.force,$('force-unit').value).label;
  $('view-force').textContent=$('result-force').textContent=load(current);
  $('load-row').hidden=!!previous;
  $('comparison-heading').hidden=$('previous-run').hidden=$('current-track').hidden=!previous;
  $('movement-change').textContent=previous?changeLabel(current.movement,previous.movement):'';
  $('stress-change').textContent=previous?changeLabel(current.stress,previous.stress):'';
  $('current-setup').textContent='Max movement';
  if(!previous)return;
  const setup=(label,run)=>[label,run.material,load(run)].filter(Boolean).join(' · ');
  $('previous-setup').textContent=setup('Before',previous);
  $('current-setup').textContent=setup('Now',current);
  $('previous-movement').textContent=`${formatQuantity(previous.movement)} mm`;
  // Both bars use the same physical scale, independent of display exaggeration.
  const longest=Math.max(previous.movement,current.movement)||1;
  $('previous-bar').style.width=(100*previous.movement/longest)+'%';
  $('current-bar').style.width=(100*current.movement/longest)+'%';
}

function updateLegend(){
  $('heat-material').textContent=[state.lastRun.material,loadDisplay(state.result.force_newtons,'N').label].filter(Boolean).join(' · ');
  $('colour-scale').value=viewer.scaleMode;
  $('scale-mode').textContent={fixed:'Fixed scale',relative:'Rescaled each test',locked:'Range held'}[viewer.scaleMode];
  const stops=viewer.heatmapStops;
  // Fitted ranges are linear, so three labels also fit small exponential values.
  const labels=viewer.scaleMode==='fixed'?stops:[0,stops.at(-1)/2,stops.at(-1)];
  $('heat-labels').replaceChildren(...labels.map((value,i)=>{
    const label=document.createElement('span');
    label.style.left=(100*i/(labels.length-1))+'%';
    label.textContent=formatQuantity(value)+(i===labels.length-1?'+':'');
    return label;
  }));
}
$('colour-scale').onchange=()=>{
  viewer.setScaleMode($('colour-scale').value);
  updateLegend();
};
function setHeatmap(heatmap){if(!state.result)return;viewer.heatmap=heatmap;viewer.recolor();$('show-heatmap').classList.toggle('selected',heatmap);$('show-original').classList.toggle('selected',!heatmap);$('heatmap-legend').hidden=!heatmap;}
$('show-heatmap').onclick=()=>setHeatmap(true);$('show-original').onclick=()=>setHeatmap(false);
function updateMovement(){viewer.setDeformation($('deformation').checked);$('deformation-label').hidden=!viewer.deform;$('deformation-label').textContent=movementLabel(viewer.deformationFactor());}
$('deformation').onchange=()=>{if($('deformation').checked)usage.count('movement');updateMovement();};
$('movement-scale').onchange=()=>{viewer.setDeformationScale(Number($('movement-scale').value));updateMovement();};
$('help').onclick=()=>$('help-dialog').showModal();['close-help','help-done'].forEach(id=>$(id).onclick=()=>$('help-dialog').close());
$('help-dialog').addEventListener('click',e=>{if(e.target===$('help-dialog'))$('help-dialog').close();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&viewer)setMode('orbit');});

if (onDevice) {
  $('workspace-status').textContent='On-device workspace';
  $('cancel-solver').onclick=()=>{state.cancelled=true;browserApi.resetSolver('Operation cancelled. You can retry with the current selections.');};
  $('simplify-stl').onclick=()=>{if(state.file)loadFile(state.file,false,false,{review:true});};
  $('reset-solver').onclick=()=>{browserApi.resetSolver();showNotice('Solver memory released. The next run will reload your part.');};
  window.addEventListener('solver-progress', event=>{$('busy-detail').textContent=event.detail;});
}
getMaterials().then(({materials,workspace,limits})=>{
  state.materials=materials;
  if(limits?.stl_bytes)maxStlBytes=limits.stl_bytes;
  document.querySelector('.upload-limit').textContent=`Up to ${Math.round(maxStlBytes/1024/1024)} MB · ${(limits?.triangles||1000000).toLocaleString()} triangles`;
  if(workspace?.hosted){
    $('workspace-status').textContent='Public preview';
    $('upload-privacy').textContent=`Your STL is uploaded to an isolated preview server. Parts expire after ${workspace.retention_minutes} minutes and are cleared from memory on the next one-minute cleanup. Use non-sensitive designs. Your browser has a separate temporary workspace.`;
  }
  const generic=materials.filter(m=>m.brand==='Generic').sort((a,b)=>a.name.localeCompare(b.name));
  const branded=materials.filter(m=>m.brand!=='Generic').sort((a,b)=>(a.brand+a.name).localeCompare(b.brand+b.name));
  const options=(list)=>list.map(m=>`<option value="${escape(m.id)}" ${m.supported?'':'disabled'}>${escape((m.brand==='Generic'?'':m.brand+' · ')+m.name)}${m.supported?'':' · not supported in v1'}</option>`).join('');
  $('material').innerHTML=`<optgroup label="FDM baselines">${options(generic)}</optgroup><optgroup label="MakerSim material archive">${options(branded)}</optgroup>`;
  $('material').value='generic-pla';updateMaterial();updateSelections();
}).catch(()=>{usage.count('materials_failed');showNotice(onDevice ? 'Could not load the local material library. Reload the page to retry.' : 'The solver service is unavailable. Please reload shortly.');$('material').innerHTML='<option>Solver service unavailable</option>';$('material').disabled=true;});
updateForce();updateRadius();
if (!onDevice) agentWindow=new AgentWindow({
  part:()=>({file:state.file,unit:state.unit||$('stl-unit').value}),
  clearViewport,
  showGeometry:async(file,unit,{obsolete,signal})=>{
    while(state.busy)await new Promise(resolve=>window.addEventListener('makersim-idle',resolve,{once:true}));
    if(obsolete())return false;
    $('stl-unit').value=unit;
    if(!await loadFile(file,false,true,{obsolete,signal})){
      if(obsolete())return false;
      throw new Error('The session geometry could not be displayed.');
    }
    return true;
  },
  showResult:result=>result?showSimulationResult(result):invalidate(),
  notice:showNotice,
});
window.addEventListener('pagehide',()=>viewer?.dispose());
