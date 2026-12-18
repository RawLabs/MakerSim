import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import { STLLoader } from './vendor/STLLoader.js';
import { createSurfaceSampler } from './surface-interpolation.js';

const BLUE = new THREE.Color('#9FB3C8');
const HOLD = new THREE.Color('#5DE3B3');
const PULL = new THREE.Color('#FFB36A');
// Each stop occupies the same width on the legend. Closely spaced low-end
// values keep light loads visible without changing colours between solves.
export const stressRamp = [
  {mpa:0, color:'#442184'}, {mpa:0.01, color:'#364ee2'}, {mpa:0.05, color:'#11a6f1'},
  {mpa:0.2, color:'#22c3d4'},
  {mpa:1, color:'#33c7a2'}, {mpa:5, color:'#ead861'}, {mpa:20, color:'#f69b47'},
  {mpa:50, color:'#ef5c52'},
];
const HEAT = stressRamp.map(stop=>new THREE.Color(stop.color));
const fixedStops = stressRamp.map(stop=>stop.mpa);

export function stressColorIndex(stress, stops=fixedStops) {
  if(stress<=0)return 0;
  for(let i=1;i<stops.length;i++) {
    if(stress<stops[i])return i-1+(stress-stops[i-1])/(stops[i]-stops[i-1]);
  }
  return stops.length-1;
}
const v3 = (a) => new THREE.Vector3(...a);

function refineGeometry(geometry, target) {
  let positions = geometry.attributes.position.array;
  const maxTriangles=160000;
  if(positions.length/9>=maxTriangles) {
    geometry.computeVertexNormals();geometry.computeBoundingSphere();return geometry;
  }
  // Subdivide long triangles for a readable field on sparsely triangulated STLs.
  for (let pass=0;pass<14;pass++) {
    let remaining=maxTriangles-positions.length/9;
    if(remaining<=0)break;
    const next=[]; let changed=false;
    for(let i=0;i<positions.length;i+=9) {
      const a=Array.from(positions.slice(i,i+3)),b=Array.from(positions.slice(i+3,i+6)),c=Array.from(positions.slice(i+6,i+9));
      const points=[a,b,c];
      const lengths=[[0,1],[1,2],[2,0]].map(([u,w])=>points[u].reduce((s,x,k)=>s+(x-points[w][k])**2,0));
      const longest=lengths.indexOf(Math.max(...lengths));
      if(remaining>0 && lengths[longest] > target*target) {
        const u=points[longest],w=points[(longest+1)%3],other=points[(longest+2)%3];
        const mid=u.map((x,k)=>(x+w[k])/2);
        next.push(...u,...mid,...other,...mid,...w,...other); changed=true;remaining--;
      } else next.push(...a,...b,...c);
    }
    if(!changed) break;
    positions=new Float32Array(next);
  }
  geometry.dispose();
  const refined=new THREE.BufferGeometry();
  refined.setAttribute('position',new THREE.BufferAttribute(new Float32Array(positions),3));
  refined.computeVertexNormals();
  refined.computeBoundingBox();refined.computeBoundingSphere();
  return refined;
}

export class PartViewer {
  constructor(container, callbacks) {
    this.container=container; this.callbacks=callbacks;
    this.mode='orbit';this.radius=6;this.fixtures=[];this.load=null;
    this.direction=[0,0,-1];this.result=null;this.heatmap=true;this.deform=false;this.deformationScale=1;
    this.scaleMode='fixed';this.lockedScale=null;
    this.busy=false;this.span=100;this.pointerDown=false;this.dragStart=null;
    this.scene=new THREE.Scene();
    this.scene.background=new THREE.Color('#0F172A');
    this.camera=new THREE.PerspectiveCamera(38,1,.01,10000);
    this.camera.up.set(0,0,1); this.camera.position.set(100,-160,120);
    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.renderer.toneMapping=THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure=1.2;
    this.renderer.domElement.setAttribute('aria-label','3D part viewer. Use the Hold here or Pull here tool to select areas.');
    this.renderer.domElement.setAttribute('role','img');
    container.prepend(this.renderer.domElement);
    this.controls=new OrbitControls(this.camera,this.renderer.domElement);
    this.controls.enableDamping=true;this.controls.dampingFactor=.075;
    this.controls.autoRotateSpeed=.6;
    this.scene.add(new THREE.HemisphereLight('#dfebff','#293247',2.8));
    const key=new THREE.DirectionalLight('#ffffff',3.3);key.position.set(-80,-120,180);this.scene.add(key);
    const rim=new THREE.DirectionalLight('#729aff',1.5);rim.position.set(100,100,70);this.scene.add(rim);
    this.markers=new THREE.Group();this.scene.add(this.markers);
    this.raycaster=new THREE.Raycaster();this.pointer=new THREE.Vector2();
    this.brush=new THREE.Mesh(new THREE.RingGeometry(.88,1,64),new THREE.MeshBasicMaterial({color:HOLD,transparent:true,opacity:.8,side:THREE.DoubleSide,depthTest:false}));
    this.brush.visible=false;this.brush.renderOrder=20;this.scene.add(this.brush);
    this.makeGrid(100,-30);
    this.resizeObserver=new ResizeObserver(()=>this.resize());this.resizeObserver.observe(container);
    const canvas=this.renderer.domElement;
    canvas.addEventListener('pointerdown',e=>this.onDown(e),{capture:true});
    canvas.addEventListener('pointermove',e=>this.onMove(e));
    canvas.addEventListener('pointerup',e=>this.onUp(e));
    canvas.addEventListener('pointercancel',()=>this.endDrag());
    canvas.addEventListener('pointerleave',()=>{if(!this.pointerDown)this.brush.visible=false;});
    canvas.addEventListener('contextmenu',e=>e.preventDefault());
    this.resize();this.animate();
  }
  resize() {
    const {width,height}=this.renderer.domElement.getBoundingClientRect();
    this.renderer.setSize(width,height,false);this.camera.aspect=width/height;this.camera.updateProjectionMatrix();
  }
  makeGrid(size,z) {
    if(this.grid){this.scene.remove(this.grid);this.grid.geometry.dispose();this.grid.material.dispose();}
    this.grid=new THREE.GridHelper(size*2.8,28,'#344561','#22314a');
    this.grid.rotation.x=Math.PI/2;this.grid.position.z=z;
    this.grid.material.transparent=true;this.grid.material.opacity=.55;
    this.scene.add(this.grid);
  }
  animate() {
    this.animation=requestAnimationFrame(()=>this.animate());
    this.controls.update();this.renderer.render(this.scene,this.camera);
  }
  async setFile(buffer,unit='mm',solverCenter=null) {
    let geometry=new STLLoader().parse(buffer);
    const raw=geometry.attributes.position.array;
    for(const value of raw)if(!Number.isFinite(value)){geometry.dispose();throw new Error('The STL contains invalid coordinates.');}
    if(!raw.length){geometry.dispose();throw new Error('The STL contains no triangles.');}
    if(unit==='inch')geometry.scale(25.4,25.4,25.4);
    geometry.computeBoundingBox();const center=geometry.boundingBox.getCenter(new THREE.Vector3());
    if(solverCenter)center.fromArray(solverCenter);
    geometry.translate(-center.x,-center.y,-center.z);
    geometry.computeBoundingBox();const dimensions=geometry.boundingBox.getSize(new THREE.Vector3());
    const span=Math.max(...dimensions.toArray());
    // Consistently reversed STL winding is valid geometry. Normalize its outward
    // direction before contact picking and boundary-field projection.
    let signedVolume=0;
    for(let i=0;i<raw.length;i+=9) {
      signedVolume+=raw[i]*(raw[i+4]*raw[i+8]-raw[i+5]*raw[i+7])+raw[i+1]*(raw[i+5]*raw[i+6]-raw[i+3]*raw[i+8])+raw[i+2]*(raw[i+3]*raw[i+7]-raw[i+4]*raw[i+6]);
    }
    if(signedVolume<0)for(let i=0;i<raw.length;i+=9)for(let k=0;k<3;k++)[raw[i+3+k],raw[i+6+k]]=[raw[i+6+k],raw[i+3+k]];
    geometry=refineGeometry(geometry,span/40);
    if(this.part){this.scene.remove(this.part);this.part.geometry.dispose();this.part.material.dispose();}
    this.part=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:BLUE,roughness:.65,metalness:.08,side:THREE.DoubleSide}));
    this.scene.add(this.part);this.span=span;
    this.original=new Float32Array(geometry.attributes.position.array);
    this.colors=new Float32Array(this.original.length);
    geometry.setAttribute('color',new THREE.BufferAttribute(this.colors,3));
    this.fixtures=[];this.load=null;this.result=null;this.displacements=null;this.stress=null;this.fieldSamples=null;this.deform=false;this.deformationScale=1;
    this.scaleMode='fixed';this.lockedScale=null;
    this.makeGrid(span,geometry.boundingBox.min.z-span*.045);this.fit();this.redrawMarkers();this.recolor();
    return dimensions.toArray();
  }
  clearFile() {
    this.endDrag();
    if(this.part){this.scene.remove(this.part);this.part.geometry.dispose();this.part.material.dispose();this.part=null;}
    this.original=null;this.colors=null;this.fixtures=[];this.load=null;this.result=null;
    this.displacements=null;this.stress=null;this.fieldSamples=null;this.deform=false;this.deformationScale=1;this.direction=[0,0,-1];
    this.scaleMode='fixed';this.lockedScale=null;
    this.brush.visible=false;this.span=100;this.makeGrid(100,-30);this.redrawMarkers();
    this.setMode('orbit');this.setBusy(this.busy);this.fit();this.callbacks.selection();
  }
  fit() {
    const radius=this.part?.geometry.boundingSphere?.radius || 60;
    const horizontal=2*Math.atan(Math.tan(THREE.MathUtils.degToRad(this.camera.fov/2))*this.camera.aspect);
    const angle=Math.min(horizontal,THREE.MathUtils.degToRad(this.camera.fov));
    const distance=radius/Math.sin(angle/2)*1.22;
    const center=this.part?.geometry.boundingSphere?.center || new THREE.Vector3();
    this.camera.position.copy(new THREE.Vector3(.8,-1.65,1.05).normalize().multiplyScalar(distance).add(center));
    this.controls.target.copy(center);this.camera.near=Math.max(.001,radius/500);this.camera.far=radius*100;
    this.camera.updateProjectionMatrix();this.controls.update();
  }
  setMode(mode) {
    this.mode=mode;this.controls.autoRotate=false;this.controls.enabled=mode==='orbit';
    this.renderer.domElement.style.cursor=mode==='orbit'?'grab':'crosshair';this.brush.visible=false;
    if(this.result&&mode!=='orbit')this.setDeformation(false);
  }
  setRadius(radius) {this.radius=radius;this.brush.scale.setScalar(radius);}
  setBusy(busy) {this.busy=busy;this.controls.enabled=!busy&&this.mode==='orbit';}
  hit(event) {
    const rect=this.renderer.domElement.getBoundingClientRect();
    this.pointer.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);
    this.raycaster.setFromCamera(this.pointer,this.camera);
    return this.part?this.raycaster.intersectObject(this.part,false)[0]:null;
  }
  surfaceNormal(hit) {
    const normal=hit.face.normal.clone().transformDirection(this.part.matrixWorld);
    if(normal.dot(this.raycaster.ray.direction)>0)normal.negate();
    return normal;
  }
  patch(hit) {return {point:hit.point.toArray(),normal:this.surfaceNormal(hit).toArray(),radius:this.radius};}
  onDown(e) {
    if(e.button!==0||this.busy||!this.part||this.mode==='orbit')return;
    e.preventDefault();e.stopPropagation();
    const hit=this.hit(e);if(!hit)return;
    this.pointerDown=true;this.renderer.domElement.setPointerCapture(e.pointerId);
    this.callbacks.edit();
    if(this.mode==='hold')this.paint(hit);
    if(this.mode==='pull') {
      this.load=this.patch(hit);this.dragStart={x:e.clientX,y:e.clientY};
      const origin=v3(this.load.point);
      const normal=this.camera.getWorldDirection(new THREE.Vector3());
      this.dragPlane=new THREE.Plane().setFromNormalAndCoplanarPoint(normal,origin);
      this.redrawMarkers();this.callbacks.selection();
    }
  }
  paint(hit) {
    if(this.fixtures.length>=160)return;
    const patch=this.patch(hit);
    if(this.fixtures.some(p=>v3(p.point).distanceTo(hit.point)<this.radius*.55&&v3(p.normal).dot(v3(patch.normal))>.8))return;
    this.fixtures.push(patch);this.recolor();this.redrawMarkers();this.callbacks.selection();
  }
  onMove(e) {
    if(this.busy||this.mode==='orbit'||!this.part)return;
    const hit=this.hit(e);
    if(hit) {
      this.brush.visible=true;this.brush.position.copy(hit.point);
      const normal=this.surfaceNormal(hit);
      this.brush.position.addScaledVector(normal,this.span*.002);
      this.brush.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
      this.brush.scale.setScalar(this.radius);this.brush.material.color.copy(this.mode==='hold'?HOLD:PULL);
    } else this.brush.visible=false;
    if(!this.pointerDown)return;
    if(this.mode==='hold'&&hit)this.paint(hit);
    if(this.mode==='pull'&&this.dragPlane&&Math.hypot(e.clientX-this.dragStart.x,e.clientY-this.dragStart.y)>5) {
      const end=new THREE.Vector3();
      if(this.raycaster.ray.intersectPlane(this.dragPlane,end)) {
        const dir=end.sub(v3(this.load.point));
        if(dir.length()>this.span*.005){this.direction=dir.normalize().toArray();this.redrawMarkers();this.callbacks.direction(this.direction);}
      }
    }
  }
  onUp() {if(this.pointerDown){this.endDrag();this.callbacks.selection();}}
  endDrag() {this.pointerDown=false;this.dragPlane=null;this.dragStart=null;}
  setDirection(direction) {this.direction=v3(direction).normalize().toArray();this.redrawMarkers();}
  clearSelections() {this.fixtures=[];this.load=null;this.clearResult();this.redrawMarkers();this.callbacks.selection();}
  undoHold() {this.fixtures.pop();this.clearResult();this.redrawMarkers();this.callbacks.selection();}
  redrawMarkers() {
    for(const child of [...this.markers.children]) {
      this.markers.remove(child);child.traverse(o=>{o.geometry?.dispose();if(o.material)Array.isArray(o.material)?o.material.forEach(m=>m.dispose()):o.material.dispose();});
    }
    for(const patch of this.fixtures) {
      const marker=new THREE.Mesh(new THREE.SphereGeometry(this.span*.012,10,8),new THREE.MeshBasicMaterial({color:HOLD,depthTest:false}));
      marker.position.copy(v3(patch.point));marker.renderOrder=12;this.markers.add(marker);
    }
    if(this.load) {
      const origin=v3(this.load.point),normal=v3(this.load.normal);
      const ring=new THREE.Mesh(new THREE.RingGeometry(this.load.radius*.88,this.load.radius,48),new THREE.MeshBasicMaterial({color:PULL,side:THREE.DoubleSide,depthTest:false}));
      ring.position.copy(origin).addScaledVector(normal,this.span*.003);
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),normal);ring.renderOrder=15;this.markers.add(ring);
      const arrow=new THREE.ArrowHelper(v3(this.direction),origin,this.span*.4,PULL,this.span*.075,this.span*.047);
      arrow.line.material.depthTest=false;arrow.cone.material.depthTest=false;
      arrow.line.renderOrder=18;arrow.cone.renderOrder=18;this.markers.add(arrow);
      const center=new THREE.Mesh(new THREE.SphereGeometry(this.span*.018,12,10),new THREE.MeshBasicMaterial({color:PULL,depthTest:false}));
      center.position.copy(origin);center.renderOrder=19;this.markers.add(center);
    }
  }
  get heatmapStops() {
    if(this.scaleMode==='fixed')return fixedStops;
    const limit=this.lockedScale ?? this.result.heatmap_scale_mpa;
    return HEAT.map((_,i)=>limit*(i/(HEAT.length-1)));
  }
  setScaleMode(mode) {
    this.scaleMode=mode;
    this.lockedScale=mode==='locked' ? this.result.heatmap_scale_mpa : null;
    this.recolor();
  }
  recolor() {
    if(!this.part)return;
    const normal=this.part.geometry.attributes.normal.array;
    const stops=this.result&&this.heatmap ? this.heatmapStops : null;
    const patches=[...this.fixtures.map(p=>({...p,color:HOLD})),...(this.load?[{...this.load,color:PULL}]:[])];
    const mixed=new THREE.Color();
    for(let i=0;i<this.original.length;i+=3) {
      let color=BLUE;
      if(stops) {
        const index=stressColorIndex(this.stress[i/3],stops),lo=Math.floor(index);
        color=mixed.copy(HEAT[lo]).lerp(HEAT[Math.min(lo+1,HEAT.length-1)],index-lo);
      } else {
        for(const patch of patches) {
          const n=patch.normal;
          if(normal[i]*n[0]+normal[i+1]*n[1]+normal[i+2]*n[2]<=.2)continue;
          const dx=this.original[i]-patch.point[0],dy=this.original[i+1]-patch.point[1],dz=this.original[i+2]-patch.point[2];
          const depth=dx*n[0]+dy*n[1]+dz*n[2];
          if(Math.abs(depth)<this.span*.008&&dx*dx+dy*dy+dz*dz-depth*depth<=patch.radius**2)color=patch.color;
        }
      }
      color.toArray(this.colors,i);
    }
    this.part.material.color.set('#ffffff');this.part.material.vertexColors=true;
    this.part.geometry.attributes.color.needsUpdate=true;
  }
  setResult(result) {
    this.setDeformation(false);
    const sample=createSurfaceSampler(result);
    if(!this.fieldSamples) {
      const sampled=new Map(),sources=new Uint32Array(this.original.length/3);
      const normals=this.part.geometry.attributes.normal.array;
      const sums=new Float32Array(this.original.length);
      // Angle weighting makes corner normals independent of STL triangulation.
      for(let offset=0;offset<this.original.length;offset+=3) {
        const key=`${this.original[offset]},${this.original[offset+1]},${this.original[offset+2]}`;
        let source=sampled.get(key);
        if(source===undefined){source=offset;sampled.set(key,source);}
        sources[offset/3]=source;
        const base=Math.floor(offset/9)*9,corner=(offset-base)/3;
        const a=base+((corner+1)%3)*3,b=base+((corner+2)%3)*3;
        const ax=this.original[a]-this.original[offset],ay=this.original[a+1]-this.original[offset+1],az=this.original[a+2]-this.original[offset+2];
        const bx=this.original[b]-this.original[offset],by=this.original[b+1]-this.original[offset+1],bz=this.original[b+2]-this.original[offset+2];
        const angle=Math.atan2(Math.hypot(ay*bz-az*by,az*bx-ax*bz,ax*by-ay*bx),ax*bx+ay*by+az*bz);
        for(let k=0;k<3;k++)sums[source+k]+=normals[offset+k]*angle;
      }
      const offsets=new Uint32Array(sampled.values()),averaged=new Float32Array(offsets.length*3);
      offsets.forEach((offset,i)=>{
        const length=Math.hypot(sums[offset],sums[offset+1],sums[offset+2]);
        if(length>1e-8)for(let k=0;k<3;k++)averaged[i*3+k]=sums[offset+k]/length;
      });
      this.fieldSamples={offsets,averaged,sources};
    }
    const {offsets,averaged,sources}=this.fieldSamples;
    const stress=new Float32Array(sources.length),displacements=new Float32Array(this.original.length);
    // Shared STL positions must move together at corners. Average their outward
    // normals for projection, then evaluate the field just once per position.
    for(let i=0;i<offsets.length;i++) {
      const offset=offsets[i],outward=Array.from(averaged.subarray(i*3,i*3+3));
      const {indices,weights}=sample(Array.from(this.original.subarray(offset,offset+3)),outward);
      for(let j=0;j<indices.length;j++) {
        const index=indices[j],weight=weights[j];
        stress[offset/3]+=result.stress[index]*weight;
        for(let k=0;k<3;k++)displacements[offset+k]+=result.displacement[index][k]*weight;
      }
    }
    for(let offset=0;offset<this.original.length;offset+=3) {
      const source=sources[offset/3];if(source===offset)continue;
      stress[offset/3]=stress[source/3];
      for(let k=0;k<3;k++)displacements[offset+k]=displacements[source+k];
    }
    this.result=result;this.stress=stress;this.displacements=displacements;
    this.heatmap=true;this.deform=false;this.recolor();
  }
  setDeformation(enabled) {
    this.deform=enabled&&!!this.result;
    if(!this.part)return;
    const factor=this.deform?this.deformationFactor():0;
    const array=this.part.geometry.attributes.position.array;
    for(let i=0;i<array.length;i++)array[i]=this.original[i]+(this.displacements?.[i]||0)*factor;
    this.part.geometry.attributes.position.needsUpdate=true;this.part.geometry.computeVertexNormals();
    this.part.geometry.computeBoundingSphere();
    this.markers.visible=!this.deform;
  }
  setDeformationScale(scale) {
    if(!Number.isFinite(scale)||scale<.001||scale>10000)throw new RangeError('Movement scale must be between 0.001 and 10000.');
    this.deformationScale=scale;this.setDeformation(this.deform);
  }
  deformationFactor() {return this.deformationScale;}
  clearResult() {this.setDeformation(false);this.result=null;this.stress=null;this.displacements=null;this.recolor();}
  setExampleSelections() {
    // The bundled profile is centred at [25.5,0,25] mm.
    this.fixtures=[{point:[-25.5,-8,-7],normal:[0,-1,0],radius:7},{point:[-25.5,-8,14],normal:[0,-1,0],radius:7}];
    this.load={point:[32.5,0,-17],normal:[0,0,1],radius:6};this.direction=[0,0,-1];
    this.redrawMarkers();this.recolor();this.callbacks.selection();
  }
  dispose() {
    cancelAnimationFrame(this.animation);this.resizeObserver.disconnect();this.controls.dispose();
    this.scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose?.();});this.renderer.dispose();
  }
}
