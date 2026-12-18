# Dense STL import and simplification

A 500,000-triangle binary STL is about 23.84 MiB; the old 4 MiB import limit excluded it even before geometry processing. Full-resolution solves worked on the tested desktop. The dominant cost on the largest hook was the surface audit and meshing. The dense-import workflow therefore offers original and user-approved reduced surfaces while keeping the existing volume-cell budgets.

## Measurements

Fresh Chromium 158 processes on a Linux i7-14700HX with 31 GiB RAM and software WebGL. Fixtures are reproducible, generated functional CAD solids: a capped 270° swept round hook at four tessellations and a flanged bushing with a 16 mm through-bore and 2 mm wall. The specific STL from the deployment incident was unavailable. Each run loaded the local binary file, validated the solid, meshed it, applied 5 N in PLA, mapped the fields onto the original surface and displayed deformation. Times are single observations excluding network download. Native allocator behavior, browser engine and geometry all affect the results.

| Original hook facets | File MiB | Parse + initial checks | Surface audit + meshing | Solve to field preparation | WASM heap after parse / mesh / solve (MiB) | Largest sampled renderer RSS (MiB) |
|---:|---:|---:|---:|---:|---:|---:|
| 50,000 | 2.38 | 0.18 s | 1.65 s | 0.11 s | 108 / 155 / 363 | 733 |
| 100,000 | 4.77 | 0.39 s | 4.21 s | 0.13 s | 130 / 155 / 375 | 712 |
| 250,000 | 11.92 | 1.01 s | 8.57 s | 0.15 s | 187 / 224 / 464 | 755 |
| 500,000 | 23.84 | 2.14 s | 25.53 s | 0.29 s | 301 / 361 / 433 | 935 |

The worker heap is allocated linear-memory capacity at phase boundaries. It can remain large after arrays are freed. RSS was sampled from renderer processes at roughly 50 ms intervals. It includes the colocated worker and JS viewer but excludes a separate GPU process; samples can miss short peaks. The non-monotonic figures reflect allocation and collection behavior. Neither counter measures free device memory.

| Original → accepted facets | Sampled deviation upper estimate (mm) | Full / reduced max displacement (mm) | Peak sampled renderer RSS including reduction (MiB) |
|---|---:|---:|---:|
| Hook 50,000 → 25,000 | 0.02367 | 1.085402 / 1.085402 | 646 |
| Hook 100,000 → 50,000 | 0.00321 | 1.085398 / 1.085398 | 681 |
| Hook 250,000 → 50,000 | 0.01774 | 1.085402 / 1.085402 | 673 |
| Hook 500,000 → 50,000 | 0.01807 | 1.085565 / 1.085565 | 870 |
| Bushing 500,000 → 385,216 | 0.00126 | 0.074201 / 0.074201 | 908 in the retry run |

All hook pairs retained 1,053 active cells. The bushing retained 1,600. Equal displacement on this coarse grid establishes agreement for these cases. A different contact, thin connection or mesh pitch can change the result. The full bushing peaked at about 951 MiB renderer RSS. Its accepted reduced solve used about 627 MiB of WASM capacity versus 520 MiB for the original. Simplification does not guarantee lower peak allocation on an individual solve.

The first bushing candidate failed the intersection audit. The worker retried with a tighter error target, validated 385,216 facets, and presented that actual count for approval. At a test section through the cylindrical wall, the largest shift in any of the four bore or outer-wall crossings was 0.00023 mm. Volume changed by 0.0029%. The 500,000-facet hook reduced to one tenth its original count at a 0.106% volume change.

## Implementation choices

MakerSim vendors Three.js r180. Its matching SimplifyModifier clones and welds geometry, constructs object-based adjacency, and repeatedly scans remaining vertices to choose an edge. Its parameter specifies vertices to remove. Direct Meshoptimizer exposes a triangle target, an absolute error in mesh units, and a vertex lock mask. Both ran against a 10,000-facet hook using MakerSim’s vendored Three.js under Node. With a pre-indexed input, r180 produced 4,998 triangles in 129 ms; a count-oriented Meshoptimizer run produced 5,000 in 2.9 ms. This microbenchmark excludes loading and engineering validation. The published worker uses feature locks and independent validation. [r180 modifier source](https://github.com/mrdoob/three.js/blob/r180/examples/jsm/modifiers/SimplifyModifier.js) · [Meshoptimizer simplifier](https://github.com/zeux/meshoptimizer/blob/master/js/README.md)

The static package includes the MIT-licensed Meshoptimizer JS/WASM implementation. The temporary worker indexes the STL in mm, validates the original, locks both ends of edges sharper than 30°, high-valence fan centres and axis extrema, and uses topology-aware edge collapse. It retains source vertices and disables component pruning. It rereads the serialized candidate, checks closed oriented edges, shell connectivity, intersections, per-shell Euler characteristics, source-frame bounds, and a 1% volume-change ceiling. Each direction of comparison checks up to 4,096 vertices and 4,096 face centroids against opposite triangles. The mm tolerance applies to both the simplifier estimate and these sampled checks. The measurement is sampled; it cannot bound the error at every surface point or certify every thin feature.

A failed candidate cannot be applied or downloaded. One gentler retry can exceed the requested triangle target. The UI always shows the achieved count before use. STL downloads keep the source units and placement. The original File is retained for review. Rendering one comparison surface at a time bounds preview allocations. Accepted solver and display geometries share a source-frame centre. Contact points and normals stay in mm, and the existing orientation-aware boundary-face sampler maps stress and displacement back to display vertices. The volume solver’s original thin-feature and stability checks still apply.

## Admission and limits

The importer reads the 84-byte header before allocating binary facets. For ASCII it counts vertices in bounded chunks. There are hard limits of 64 MiB and 500,000 input triangles and a separate memory estimate using file encoding, input size, incoming and previous mesh counts, and a coarse device-memory class. The estimate reserves a runtime baseline and additional solve/display capacity. It is an admission policy calibrated from desktop measurements, not a live free-RAM probe. The 50,000-facet threshold opens review; users can select full resolution when the estimate permits. The candidate’s **actual** size determines whether it can be solved and whether original-surface results can be retained. Cancellation/reset releases the worker. The public build still caps standard/fine occupied cells at 1,800/3,000.

Browser engines can terminate a tab under system memory pressure. Maximum-size ASCII files, low-memory phones, concurrent tabs and arbitrary dense self-intersecting models have not been qualified.

## Reproduction

Build the static workspace as described in [the workspace guide](browser-workspace.md). On Linux with the repo Python environment and Playwright:

```sh
PYTHONPATH=. .venv/bin/python scripts/dense_hook_fixture.py /tmp/makersim-dense
node scripts/profile-dense.mjs /tmp/makersim-dense
REDUCE=1 TARGET=50000 node scripts/profile-dense.mjs /tmp/makersim-dense
SHAPE=bushing node scripts/profile-dense.mjs /tmp/makersim-dense 500000
SHAPE=bushing REDUCE=1 TARGET=50000 node scripts/profile-dense.mjs /tmp/makersim-dense 500000
node scripts/static-smoke.mjs
```

The integration smoke test imports a 100,000-facet STL through the file picker, adjusts the target, switches previews, downloads the candidate, accepts it, paints the original and compares the displayed run’s full worker fields to a native solve on the downloaded STL. All user files and computation stay local.
