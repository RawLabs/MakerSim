"""Stage the pinned scientific runtime and MakerSim solver for static hosting."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
from urllib.request import urlopen
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
PROBE = ROOT / "experiments/browser-solver"
CDN = "https://cdn.jsdelivr.net/pyodide/v314.0.2/full/"


def stage(dest, workspace=False, cache=None):
    dest.mkdir(parents=True, exist_ok=True)
    if any(dest.iterdir()):
        raise ValueError("Choose an empty output directory")
    runtime = dest / "runtime"
    runtime.mkdir()

    def download(name, digest=None):
        cached = cache / name if cache else None
        if cached and cached.exists():
            data = cached.read_bytes()
        else:
            with urlopen(CDN + name, timeout=90) as response:
                data = response.read()
        if digest and hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"Checksum mismatch for {name}")
        (runtime / name).write_bytes(data)

    bootstrap = {
        "pyodide-lock.json": "c963d22858f6bcb8f41586a2142f03905ab370c88ea22a86a2736e95fac2a8f3",
        "pyodide.asm.mjs": "c7eccdfeb7a8419d61f910f0685b45cd5610b7ff5bbe844c3c1050ee6623b641",
        "pyodide.asm.wasm": "f7a8a169e513791e18fa0790fb69d6f2656b779e9012ba57e03e973f0df0b39f",
        "pyodide.mjs": "955d2088bbb7fc79a73c4802aca2370c1d95bfdfaffa4121e0faebda2b0ea3f9",
        "python_stdlib.zip": "101a9c94ca6304c1478c89b7b595136b9a51b4289bdc5b467d86db553efee9b3",
    }
    for name, digest in bootstrap.items():
        download(name, digest)
    packages = json.loads((runtime / "pyodide-lock.json").read_text())["packages"]
    pending = ["numpy", "scipy", "pydantic"]
    seen = set()
    while pending:
        name = pending.pop().replace("_", "-")
        if name not in seen:
            package = packages[name]
            download(package["file_name"], package["sha256"])
            seen.add(name)
            pending.extend(package["depends"])
    with ZipFile(dest / "solver.zip", "w", ZIP_DEFLATED) as bundle:
        modules = "__init__ geometry hexa limits materials print_model preview schemas solver".split()
        files = [f"backend/{module}.py" for module in modules]
        files += ["backend/data/" + name for name in (
            "materials.json", "fdm_baselines.json", "makersim_filament_master.csv",
            "BASELINE_LICENSE", "bracket-test.json", "backpack-bracket.stl")]
        for path in files + ["LICENSE"]:
            bundle.write(ROOT / path, path)
        if workspace:
            for module in ("workspace.py", "reduction.py"):
                bundle.write(ROOT / "browser" / module, module)
        else:
            bundle.write(PROBE / "probe.py", "probe.py")
    if workspace:
        sys.path.insert(0, str(ROOT))
        from backend.materials import MATERIALS
        (dest / "materials.json").write_text(json.dumps(list(MATERIALS.values())))
        shutil.copy(ROOT / "backend/data/backpack-bracket.stl", dest)
        shutil.copy(ROOT / "browser/worker.js", dest)
        package = ROOT / "frontend/node_modules/meshoptimizer"
        shutil.copy(package / "meshopt_simplifier.js", dest)
        notices = dest / "licenses"
        shutil.copytree(ROOT / "browser/licenses", notices)
        shutil.copy(ROOT / "frontend/src/vendor/LICENSE", notices / "Three.txt")
        shutil.copy(package / "LICENSE.md", notices / "Meshoptimizer.txt")
        for asset in dest.rglob("*"):
            if asset.is_file() and asset.stat().st_size > 25 * 1024**2:
                raise ValueError(f"Asset exceeds the Pages per-file limit: {asset.name}")
        return
    for name in ("index.html", "worker.js"):
        shutil.copy(PROBE / name, dest / name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--workspace", action="store_true")
    parser.add_argument("--cache", type=Path, help="Optional directory of pinned runtime files")
    args = parser.parse_args()
    stage(args.directory, args.workspace, args.cache)
