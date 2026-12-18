import assert from 'node:assert/strict';
import {inspectStl} from '../frontend/src/import-budget.js';
const binary=facets=>{
  const header=new Uint8Array(84);
  new DataView(header.buffer).setUint32(80,facets,true);
  return new Blob([header,new Uint8Array(50*facets)]);
};
const dense=binary(500000);
const desktop=await inspectStl(dense,0,8);
assert.equal(desktop.triangles,500000);
assert.ok(desktop.direct && desktop.retain && desktop.canSolve(desktop.target,500000));
await assert.rejects(inspectStl(dense,0,2),/memory/);
await assert.rejects(inspectStl(binary(500001),0,8),/500,000/);
await assert.rejects(inspectStl({size:64*1024**2+1},0,8),/64 MiB/);
const ascii=new Blob(['solid test\n',' vertex 0 0 0\n'.repeat(15),'endsolid\n']);
assert.equal((await inspectStl(ascii,0,4)).triangles,5);
