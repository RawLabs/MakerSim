import { loadPyodide } from "./runtime/pyodide.mjs";

async function initialize() {
  const py = await loadPyodide({ indexURL: new URL("./runtime/", self.location).href });
  await py.loadPackage(["numpy", "scipy", "pydantic"]);
  const response = await fetch("./solver.zip");
  if (!response.ok) throw Error("Could not load solver bundle");
  py.unpackArchive(await response.arrayBuffer(), "zip");
  py.runPython("from probe import run; import json");
  return py;
}
const ready = initialize();
self.onmessage = async ({ data }) => {
  try {
    const py = await ready;
    const sizes = { small: [16, 4800], standard: [28, 4800], fine: [40, 8000] };
    const [resolution, budget] = sizes[data];
    const report = JSON.parse(py.runPython(`json.dumps(run(${resolution}, ${budget}))`));
    // Diagnostic for this pinned runtime. Linear memory excludes JS and GPU allocations.
    report.wasmHeapMiB = py._module?.HEAPU8?.byteLength / 2 ** 20;
    self.postMessage(report);
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
