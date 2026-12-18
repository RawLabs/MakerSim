import { loadPyodide } from './runtime/pyodide.mjs';

let runtime, currentModel, pyRuntime;
const progress = stage => self.postMessage({stage, heapMiB: pyRuntime?._module.HEAPU8.byteLength / 2**20});

async function initialize() {
  progress('Loading the on-device solver…');
  const py = await loadPyodide({indexURL: new URL('./runtime/', self.location).href});
  await py.loadPackage(['numpy', 'scipy', 'pydantic']);
  const archive = await fetch('./solver.zip');
  if (!archive.ok) throw Error('Solver files are unavailable. Reload and retry.');
  py.unpackArchive(await archive.arrayBuffer(), 'zip');
  py.runPython('from workspace import dispatch');
  pyRuntime = py;
  return py;
}

// The temporary worker is terminated after the preview, releasing both WASM heaps.
async function reduceMesh(py, data) {
  const {MeshoptSimplifier} = await import('./meshopt_simplifier.js');
  await MeshoptSimplifier.ready;

  progress('Validating original surface and locking sharp edges…');
  py.runPython("from workspace import workspace; import numpy as np; from reduction import shell_topology, feature_locks, check_candidate");
  py.runPython("mesh = workspace.mesh; topology = shell_topology(mesh)");
  function array(expression) {
    const proxy = py.runPython(expression);
    try { return proxy.toJs(); } finally { proxy.destroy(); }
  }
  const count = py.runPython("len(mesh.faces)");
  const positions = array("mesh.vertices.astype(np.float32).ravel()");
  const indices = array("mesh.faces.astype(np.uint32).ravel()");
  const locks = array("feature_locks(mesh)");
  const requested = Math.min(count,data.target);
  const attempts = [
    {target:requested,tolerance:data.tolerance},
    {target:Math.max(requested,Math.ceil(count*.3)),tolerance:data.tolerance/4},
  ];
  for(const [index,attempt] of attempts.entries()){
    progress(index ? 'Checking a gentler reduction after the first candidate failed validation…' : 'Reducing the surface…');
    const [faces,error] = MeshoptSimplifier.simplifyWithAttributes(indices,positions,3,
      new Float32Array(0),0,[],locks,3*attempt.target,attempt.tolerance,['ErrorAbsolute','Regularize']);
    if(faces.length===indices.length)throw Error('No triangles could be removed while preserving the selected features.');
    py.globals.set('reduced',faces);
    py.globals.set('tolerance',data.tolerance);
    progress('Checking exported STL, topology and surface distances…');
    try {
      py.runPython("output, deviation, change = check_candidate(mesh, np.asarray(reduced.to_py()), unit, tolerance, topology)");
    } catch(error) {
      if(!String(error).includes('ValueError:'))throw error;
      if(index===0)continue;
      throw Error('Both candidates failed surface validation. Use the original or try a tighter tolerance.');
    }
    const bytes = array("np.frombuffer(output, dtype=np.uint8)");
    return {bytes, count, triangles:faces.length/3, estimated:error, retried:index>0,
      deviation:py.runPython('deviation'), volumeChange:py.runPython('change')};
  }
}

self.onmessage = async ({data}) => {
  try {
    runtime ??= initialize();
    const py = await runtime;
    let reply;
    if (currentModel !== data.modelId) {
      progress('Reading and checking the STL…');
      const bytes = new Uint8Array(await data.file.arrayBuffer());
      py.globals.set('stl_bytes', bytes);
      py.globals.set('unit', data.unit);
      py.globals.set('model_id', data.modelId);
      py.globals.set('triangle_limit', data.triangleLimit);
      try {
        reply = JSON.parse(py.runPython("dispatch('open', stl_bytes.to_bytes(), unit, model_id, triangle_limit)"));
      } finally {
        py.globals.delete('stl_bytes');
      }
      if (!reply.error) currentModel = data.modelId;
    }
    if (data.operation === 'reduce' && !reply?.error) {
      const result = await reduceMesh(py, data);
      self.postMessage({result,heapMiB:py._module.HEAPU8.byteLength/2**20},[result.bytes.buffer]);
      return;
    }
    if (data.operation === 'solve' && !reply?.error) {
      py.globals.set('payload', JSON.stringify(data.payload));
      py.globals.set('progress', progress);
      reply = JSON.parse(py.runPython("dispatch('simulate', payload, progress)"));
    }
    self.postMessage({...reply, heapMiB: py._module.HEAPU8.byteLength / 2 ** 20});
  } catch (error) {
    const memory = /memory|allocation|out of bounds/i.test(String(error));
    const reason = String(error).match(/(?:ValueError|SimulationError): ([^\n]+)/)?.[1];
    self.postMessage({fatal: true, error: memory
      ? 'The browser ran out of solver memory. Try Standard detail or a simpler STL.'
      : reason || 'The browser solver stopped. Retry to reload it. ' + String(error)});
  }
};
