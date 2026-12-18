import * as THREE from './vendor/three.module.js';
import {OrbitControls} from './vendor/OrbitControls.js';
import {STLLoader} from './vendor/STLLoader.js';
import {reduceModel,resetSolver} from './browser-api.js';

export async function reviewMesh(file,unit,plan) {
  const dialog=document.createElement('dialog');
  dialog.className='mesh-review';
  dialog.innerHTML=`<h2>Choose a simulation mesh</h2><p data-info></p>
    <div class="mesh-buttons mesh-choice"><button data-original>Use original</button><button data-generate>Preview a lighter mesh</button></div>
    <details class="mesh-settings"><summary>Adjust preview settings</summary>
    <label>Target triangles <input type="number" data-target min="4" step="1"></label>
    <label>Surface tolerance (mm) <input type="number" data-tolerance value="0.12" min="0.0001" max="1" step="any"></label>
    </details>
    <div class="mesh-viewport"></div><div class="mesh-buttons"><button data-before>Original</button><button data-after disabled>Reduced</button>
    <label><input type="checkbox" data-wire> Wireframe</label></div>
<p role="status" data-status></p>
    <label data-retain hidden><input type="checkbox" data-keep> Paint and show results on the original STL</label>
    <div class="mesh-buttons"><button data-use hidden disabled>Use reduced mesh</button><button data-download hidden disabled>Download STL</button>
    <button data-cancel>Cancel</button></div>`;
  document.body.append(dialog);
  const el=name=>dialog.querySelector('[data-'+name+']');
  const target=el('target'), tolerance=el('tolerance'), status=el('status');
  target.value=plan.target;target.max=plan.triangles;
  el('info').textContent=`${file.name} · ${plan.triangles.toLocaleString()} triangles.`;
  el('keep').checked=plan.retain;el('keep').disabled=!plan.retain;
  el('original').disabled=!plan.direct;
  if(!plan.direct)status.textContent='This part exceeds the estimated full-resolution solve budget. Preview a lighter mesh to continue.';
  let reduced, reducedCount=0, selection, workerBusy=false, generation=0, renderer, controls, surface, material;
  dialog.showModal();
  const closed=new Promise(done=>dialog.addEventListener('close',done,{once:true}));
  function finish(value){selection=value;dialog.close();}
  el('cancel').onclick=()=>finish(null);
  el('original').onclick=()=>finish({solver:file,display:file});
  el('use').onclick=()=>finish({solver:reduced,display:el('keep').checked?file:reduced});
  const progress=e=>{if(workerBusy)status.textContent=e.detail;};
  window.addEventListener('solver-progress',progress);
  try{
    const viewport=dialog.querySelector('.mesh-viewport');
    const scene=new THREE.Scene();
    renderer=new THREE.WebGLRenderer({antialias:true});
    renderer.setSize(viewport.clientWidth,viewport.clientHeight);
    viewport.append(renderer.domElement);
    const camera=new THREE.PerspectiveCamera(40,viewport.clientWidth/viewport.clientHeight,.01,1e5);
    controls=new OrbitControls(camera,renderer.domElement);
    const render=()=>renderer.render(scene,camera);
    controls.addEventListener('change',render);
    material=new THREE.MeshNormalMaterial({flatShading:true});
    let displayed, loading;
    async function show(model){
      if(loading===model || (!loading && displayed===model))return;
      loading=model;
      const version=++generation;
      const bytes=await model.arrayBuffer();
      if(!dialog.open || version!==generation)return;
      loading=null;
      const geometry=new STLLoader().parse(bytes);
      geometry.computeBoundingSphere();
      const {center,radius}=geometry.boundingSphere;
      if(surface){scene.remove(surface);surface.geometry.dispose();}
      else {
        controls.target.copy(center);
        camera.position.copy(center).addScaledVector(new THREE.Vector3(1,-2,1).normalize(),radius*3.7);
        camera.near=Math.max(radius/10000,1e-7);camera.far=radius*30;camera.updateProjectionMatrix();
        controls.update();
      }
      displayed=model;surface=new THREE.Mesh(geometry,material);scene.add(surface);render();
      el('before').setAttribute('aria-pressed',String(model===file));el('after').setAttribute('aria-pressed',String(model!==file));
    }
    const showFile=model=>show(model).catch(error=>{status.textContent=error.message;});
    el('wire').onchange=()=>{material.wireframe=el('wire').checked;render();};
    el('before').onclick=()=>showFile(file);el('after').onclick=()=>showFile(reduced);
    function checkBudget(){
      el('use').disabled=!reduced || !plan.canSolve(reducedCount,el('keep').checked?plan.triangles:reducedCount);
    }
    el('keep').onchange=checkBudget;
    function invalidate(){
      reduced=null;
      el('use').disabled=el('download').disabled=el('after').disabled=true;
      status.textContent='Generate a preview with the current settings.';
      showFile(file);
    }
    target.oninput=tolerance.oninput=invalidate;
    el('generate').onclick=async()=>{
      if(!target.reportValidity()||!tolerance.reportValidity()||!target.value||!tolerance.value)return;
      invalidate();workerBusy=true;
      target.disabled=tolerance.disabled=el('generate').disabled=true;
      try {
        const result=await reduceModel(file,unit,target.valueAsNumber,tolerance.valueAsNumber);
        if(!dialog.open)return;
        reduced=new File([result.bytes],file.name.replace(/\.stl$/i,'-simplified.stl'),{type:'model/stl'});
        el('use').hidden=el('download').hidden=el('retain').hidden=false;
        reducedCount=result.triangles;
        await show(reduced);
        status.textContent=`${result.retried?'Gentler reduction used. ':''}${result.triangles.toLocaleString()} triangles · sampled deviation ≤ ${result.deviation.toPrecision(3)} mm · volume change ${(100*result.volumeChange).toFixed(3)}%. Closed surface, shell topology and bounds checked.`;
        el('download').disabled=el('after').disabled=false;
        if(!plan.canSolve(reducedCount,plan.triangles)){
          el('keep').checked=false;el('keep').disabled=true;
        } else el('keep').disabled=!plan.retain;
        checkBudget();
        if(el('use').disabled)status.textContent+=' This candidate exceeds the estimated solve budget. Download it or try a smaller target.';
      }catch(error){status.textContent=error.message;}
      finally{target.disabled=tolerance.disabled=el('generate').disabled=false;workerBusy=false;}
    };
    el('download').onclick=()=>{
      const url=URL.createObjectURL(reduced),link=document.createElement('a');
      link.href=url;link.download=reduced.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    };
    showFile(file);
    await closed;
    return selection;
  }finally{
    if(workerBusy)resetSolver('Preview cancelled.');
    window.removeEventListener('solver-progress',progress);
    controls?.dispose();surface?.geometry.dispose();material?.dispose();renderer?.dispose();renderer?.forceContextLoss();
    dialog.remove();
  }
}
