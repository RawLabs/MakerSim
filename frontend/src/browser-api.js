const assets = new URL('./solver/', document.baseURI);
import {limits} from './import-budget.js';
export {limits};
let worker, pending;
export const exampleURL = new URL('backpack-bracket.stl', assets);
export async function getMaterials() {
  const response = await fetch(new URL('materials.json', assets));
  if (!response.ok) throw Error('Cannot load the material library.');
  return {materials: await response.json(), limits};
}

export function resetSolver(message = 'Solver reset. Your file and selections are available for another run.') {
  worker?.terminate();
  worker = undefined;
  pending?.reject(new Error(message));
  pending = undefined;
}

function request(data) {
  if (pending) return Promise.reject(new Error('A browser operation is already running.'));
  if (!worker) {
    const active = new Worker(new URL('worker.js', assets), {type: 'module'});
    worker = active;
    active.onerror = () => {
      if (worker === active) resetSolver('The worker stopped. Retry with Standard detail or a smaller part.');
    };
    active.onmessage = ({data}) => {
      if (worker !== active || !pending) return;
      if (data.stage) {
        window.dispatchEvent(new CustomEvent('solver-progress', {detail: data.stage}));
        return;
      }
      if (data.fatal) return resetSolver(data.error);
      const job = pending;
      pending = undefined;
      if (data.error) job.reject(new Error(data.error));
      else job.resolve(data.result);
    };
  }
  return new Promise((resolve, reject) => {
    pending = {resolve, reject};
    try { worker.postMessage({...data, triangleLimit: limits.triangles}); }
    catch (error) { resetSolver(error.message); }
  });
}

export function uploadModel(file, unit) {
  if (file.size > limits.stl_bytes) throw Error('This STL exceeds the 64 MiB browser input budget.');
  resetSolver();
  return request({operation: 'open', file, unit, modelId: crypto.randomUUID()});
}

export function simulate(payload, file, unit) {
  return request({operation: 'solve', file, unit, modelId: payload.model_id, payload});
}

export async function reduceModel(file, unit, target, tolerance) {
  resetSolver();
  try {
    return await request({operation:'reduce',file,unit,modelId:crypto.randomUUID(),target,tolerance});
  } finally { resetSolver(); }
}
