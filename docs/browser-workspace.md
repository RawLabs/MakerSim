# Browser workspace

The static workspace runs MakerSim’s Python parser, mesher and direct sparse solver on the visitor’s device. Choose a local STL or the bundled bracket, paint holds and a pull, set material and load, and select **Simulate**. The heatmap, displacement display, movement scale, direction controls and STL units use the existing viewer. The workspace accepts one active job per tab.

## Compare two tests

1. Choose **Try the example**, set the load to **0.1 N** and select **Simulate**.
2. Change only the load to **0.2 N** and simulate again. Look at the inside bend of the bracket. The stress rises and the **Now** movement bar is twice as long as **Before**. [Compare the two screenshots](../README.md#load-path-preview).
3. Keep the same load and change PLA to PETG. The stress map may look similar. The bars compare how far each filament moves, even if you exaggerate movement in the 3D view.

The legend shows the total pull in newtons and the stress at each spot in MPa (N/mm²). The default colours stay fixed across tests. Red covers 50 MPa and above. Colour alone cannot establish whether the part will break.

For a closer look, open **About this preview → Colour scale**. **Fit each test** stretches the colours to reveal differences within a run. **Fit once and keep this range** keeps the fitted range for later tests on this part. Choose **Fixed across all tests** to return to the default. Loading a new part resets the scale and comparison.

The circular arrow starts and stops rotation. **Feedback & bugs** opens a public GitHub issue draft in a new tab. MakerSim leaves your model and simulation results out of the draft.

## Build and serve

Run from the repository root with Node/npm and Python 3.11+ available. The build downloads pinned Pyodide files and verifies their SHA-256 digests, including transitive wheels. Python scientific packages are included in the browser artifact.

```sh
npm --prefix frontend ci
npm --prefix frontend run build:browser
python3 -m http.server 8001 --bind 127.0.0.1 --directory frontend/dist-browser
```

Open `http://127.0.0.1:8001/`. For a subsequent build using already downloaded runtime files, append `-- --cache /path/to/runtime` to the build command. Keep the cache outside the output directory because Vite replaces the output on rebuild. HTTP on localhost or HTTPS is required. A file opened directly from disk cannot load the module worker.

## Upload the simulator to Cloudflare

For a release with the private weekly usage report, follow the [analytics setup and packaging instructions](../deploy/analytics/README.md). The standard ZIP below leaves usage counts off.

Build the browser workspace first. From the repository root, package the freshly built files with this command.

```sh
(cd frontend/dist-browser && python3 -m zipfile -c ../makersim-multipart.zip index.html favicon.svg assets solver)
python3 -m zipfile -t frontend/makersim-multipart.zip
```

1. Open **Workers & Pages** in the Cloudflare dashboard. Select **makersim-browser** and confirm its production domain is `makersim.rawcastdigital.com`.
2. Choose **New deployment** or **Create deployment**. For a dashboard upload, select `frontend/makersim-multipart.zip`. Confirm that `index.html`, `assets/` and `solver/` appear at the archive root.
3. Choose **Production** if prompted and deploy. Keep the existing domain and DNS settings.
4. Hard-refresh the simulator. Run **Try the example**, then open a two-piece STL. Check that excluding and restoring a piece updates the dimensions. With both pieces included, apply a hold and pull on opposite halves and confirm the heatmap appears.

The archive includes the Python solver, browser worker, WASM runtime, material catalog, sample and licenses. Rebuild the ZIP after each change. The solver runs on the device. The optional [usage report](../deploy/README.md) runs separately.

For a Git-integrated Pages project, use root directory `frontend`, build command `npm run build:browser` and output directory `dist-browser`. Keep the sibling Python sources and data available to the build.

## Choose pieces in an STL

Open **Your part → Pieces** to include or exclude pieces without modifying the source file. Keep at least one selected. Changing the selection resets the hold and pull locations and clears previous results. To simplify one piece, isolate it first.

For a clamp, keep both halves in their assembled positions. The solver treats the joint as bonded and assumes fasteners are at least as strong as the print. It can bridge one empty mesh cell between pieces. A finer mesh may reveal a gap that prevents bonding. Review the [assembly assumptions](../README.md#multi-piece-stls) before interpreting the result.

## Resource handling

The browser inspects STL size, encoding and facet count before importing. Single solids above 50,000 triangles open a mesh review. Assemblies that fit the direct solve budget open at full resolution for piece selection. On the tested desktop the upper envelope is 500,000 triangles and 64 MiB. Smaller device budgets can limit individual operations earlier. See the [dense-import measurements and safeguards](dense-import.md). Standard requests 28 cells across the longest axis with an occupied-cell budget of 1,800. Fine requests 40 with a budget of 3,000. These conservative MVP budgets differ from the native 4,800/8,000 budgets. Adaptive meshing reports its actual size and coarsening in the result. Budgets limit problem size; actual factorization memory also depends on topology.

Progress reports runtime load, STL checks, meshing, solving and surface-field preparation. Repeated simulations reuse the volume while model and detail match. Cancel terminates the worker. **Reset solver memory** releases the idle worker; the next solve rebuilds from the local File and current selections. Replacing a file releases the previous worker. A rejected replacement can be followed by a new solve of the previous part. A browser or OS that terminates the entire tab may require reopening the file. This release has no persistent file store or offline installation flow.

## Simplify a local STL

Choose **Simplify STL** on an imported part, or open a larger STL directly. Choose **Use original** to continue directly when the part fits. Choose **Preview a lighter mesh** to inspect a reduction. **Adjust preview settings** contains the suggested triangle target and millimetre tolerance. Toggle **Original**, **Reduced** and **Wireframe** at the same camera pose. The report shows the achieved count, sampled deviation and volume change. **Use reduced mesh** accepts the candidate. **Download STL** saves it in the source units and placement.

Painting and result display use the original surface by default where memory permits. Both surfaces use the accepted solver mesh’s source centre and millimetre frame. Reopening the review on the same model preserves the painted patches and invalidates the previous result when you accept a mesh. Closing the review leaves the previous workspace available. A fresh solve is required to compare variants.

## Verification

`scripts/static-smoke.mjs` serves the built artifact on loopback, imports STLs via the file input, paints the actual WebGL scene and compares every displacement and stress sample with native FastAPI’s numerical entry point. It checks the three colour scales, rotation, movement controls and the feedback link. It also tests cancellation during the solve stage, reset, size/facet rejection and recovery, a second material and geometry, and both mesh detail settings. The test checks topology exactly and fields at rtol 1e-6, atol 1e-8. It also checks that observed requests are same-origin GETs. A Playwright installation, Chromium and the repository Python venv are test dependencies only.

```sh
node scripts/static-smoke.mjs
```

Set `MAKERSIM_PLAYWRIGHT_MODULE` to the Playwright ESM entry point or `MAKERSIM_CHROMIUM` to a browser executable when using an external installation.

Measured on desktop Chromium 158 with an i7-14700HX. These measurements use painted contact patches, which differ from the built-in example.

| Test | Active cells | Maximum displacement | Worker heap after result |
|---|---:|---:|---:|
| Bracket, PLA, down 5 lbf, eight identical standard runs | 1,344 | 0.879271 mm | 401 MiB initially, 481 MiB at run 2 and through run 8 |
| Same painted bracket, PETG, down 50 lbf after reset | 1,344 | 14.608265 mm | 401 MiB |
| 60 mm beam, PETG, up 50 lbf, standard | 756 | 34.657579 mm | 284 MiB |
| Same beam, fine, after rejected replacement | 1,920 | 35.792480 mm | 518 MiB |

Heap numbers are allocated WASM linear-memory capacity, excluding GPU and browser JS memory. Large beam displacement here exercises numerical parity outside a useful small-strain physical regime. These cases establish transport and numerical consistency on the tested desktop. Mobile capacity, other browser engines, maximum-budget meshes and production CDN behaviour remain unverified.
