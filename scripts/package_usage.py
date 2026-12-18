"""Build the browser simulator with usage counts and verify its upload ZIP."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile
from urllib.parse import urlsplit
from zipfile import ZIP_DEFLATED, ZipFile

from stage_browser import stage

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / 'frontend'


def origin(text):
    url = urlsplit(text.strip())
    if (url.scheme != 'https' or not url.hostname or url.username or url.password
            or url.path not in ('', '/') or url.query or url.fragment or url.netloc != url.hostname):
        raise argparse.ArgumentTypeError('Use the HTTPS site origin, such as https://app.example.com')
    return 'https://' + url.hostname


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('simulator', type=origin)
    parser.add_argument('collector', type=origin)
    args = parser.parse_args()
    if args.simulator == args.collector:
        parser.error('Use a separate Worker origin for the collector.')
    output = FRONTEND / 'makersim-usage.zip'
    with tempfile.TemporaryDirectory() as tmp:
        dist = Path(tmp) / 'site'
        env = dict(os.environ, VITE_USAGE_SITE=args.simulator, VITE_USAGE_COLLECTOR=args.collector)
        subprocess.run(['npm', 'run', 'build', '--', '--mode', 'browser', '--base', './',
                        '--outDir', str(dist)], cwd=FRONTEND, env=env, check=True)
        stage(dist / 'solver', workspace=True, cache=FRONTEND / 'dist-browser/solver/runtime')
        with ZipFile(output, 'w', ZIP_DEFLATED) as archive:
            for file in sorted(dist.rglob('*')):
                if file.is_file():
                    archive.write(file, file.relative_to(dist))
        with ZipFile(output) as archive:
            if archive.testzip() or not {'index.html','solver/solver.zip'} <= set(archive.namelist()):
                raise ValueError('Invalid browser package')
    print(f'Upload {output} to {args.simulator}')
