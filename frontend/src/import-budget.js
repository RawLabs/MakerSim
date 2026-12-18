// Coarse device classes are a planning budget, never a measurement of free RAM.
const MiB = 1024 ** 2;
export const limits = {stl_bytes:64*MiB, triangles:500_000};

export async function inspectStl(file, previousTriangles=0, deviceGiB=navigator.deviceMemory) {
  if(file.size>limits.stl_bytes) throw Error('This file exceeds the 64 MiB browser input budget.');
  const header=await file.slice(0,84).arrayBuffer();
  const count=header.byteLength===84 ? new DataView(header).getUint32(80,true) : 0;
  const binary=header.byteLength===84 && 84+50*count===file.size;
  let triangles=count;
  if(!binary) {
    if(!/^\s*solid\b/i.test(new TextDecoder().decode(header))) throw Error('Invalid STL header or truncated binary STL.');
    // Count facets before allocating decoded coordinates. Carry a partial token across chunks.
    let carry='', vertices=0;
    for(let start=0;start<file.size;start+=MiB) {
      const text=carry+await file.slice(start,start+MiB).text();
      const cut=start+MiB<file.size ? text.lastIndexOf('\n')+1 : text.length;
      carry=text.slice(cut);
      if(carry.length>MiB) throw Error('ASCII STL contains an oversized line.');
      vertices+=(text.slice(0,cut).match(/\bvertex\s/g)||[]).length;
    }
    triangles=vertices/3;
  }
  if(!Number.isInteger(triangles)||triangles<4) throw Error('The STL contains too few complete triangles.');
  if(triangles>limits.triangles) throw Error('This STL exceeds the profiled envelope of 500,000 triangles.');
  const budget=(deviceGiB<=2 ? 896 : deviceGiB<=4 || !deviceGiB ? 1152 : 1536)*MiB;
  const base=640*MiB+previousTriangles*320+file.size*(binary?2:6);
  const estimate=base+triangles*1000;
  if(estimate>budget) throw Error('Estimated import and validation memory exceeds this device budget. Open this file in a fresh desktop tab or use the native workspace.');
  // Reserve a sparse-solve allowance, including any dense original display.
  const canSolve=(solverTriangles,displayTriangles)=>base+192*MiB+solverTriangles*680+displayTriangles*320<budget;
  return {triangles, binary, canSolve, target:Math.min(50000,Math.max(4,Math.round(triangles/2)),Math.max(4000,Math.floor((budget-base)/6000))),
    retain:estimate+triangles*360<budget, direct:canSolve(triangles,triangles)};
}
