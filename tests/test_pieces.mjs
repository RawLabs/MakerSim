import assert from 'node:assert/strict';
import {selectedStl} from '../frontend/src/pieces.js';
import {createSurfaceSampler} from '../frontend/src/surface-interpolation.js';

const binary=new Uint8Array(84+3*50);
new DataView(binary.buffer).setUint32(80,3,true);
binary[84]=1;
binary[184]=3;
const source=new File([binary],'clamp.stl');
const config={source,labels:String.fromCharCode(0,255,1),included:[false,true]};
const selection=await selectedStl(config);
const view=new DataView(await selection.arrayBuffer());
assert.equal(view.byteLength,134);
assert.equal(view.getUint32(80,true),1);
assert.equal(view.getUint8(84),3);
assert.equal(await selectedStl({...config,included:[true,true]}),source);
const ascii=new File(['solid a\nfacet first endfacet\nendsolid a\nsolid b\nfacet second endfacet\nendsolid b'],'parts.stl');
const subset=await selectedStl({...config,source:ascii,labels:String.fromCharCode(0,1)});
assert.equal(await subset.text(),'solid selection\nfacet second endfacet\nendsolid selection\n');

const sample=createSurfaceSampler({mesh:{cell_mm:2,cell_size_mm:[2,1,1]},
  positions:[[0,0,0],[2,0,0],[2,1,0],[0,1,0],[0,0,1],[2,0,1],[2,1,1],[0,1,1]],
  surface_quads:[[0,1,2,3]],bonded_cells:[[0,1,2,3,4,5,6,7]]});
assert.deepEqual(sample([1,.5,.5],[1,0,0]).weights,Array(8).fill(.125));
