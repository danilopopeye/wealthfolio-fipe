#!/usr/bin/env python3
"""Package the addon as a zip that installs from Wealthfolio's Settings > Addons.

Same layout as the template's `zip -r` script, for machines without the `zip`
binary: `manifest.json` and `README.md` at the root, the bundle under `dist/`.
"""

import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INCLUDE_FILES = ["manifest.json", "README.md"]
INCLUDE_DIRS = ["dist", "assets"]
EXCLUDED_SUFFIXES = (".map", ".zip")


def main() -> int:
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    if not (ROOT / manifest["main"]).is_file():
        print(f"missing {manifest['main']}: run the build first", file=sys.stderr)
        return 1

    target = ROOT / "dist" / f"wealthfolio-{manifest['id']}-addon-{manifest['version']}.zip"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in INCLUDE_FILES:
            path = ROOT / name
            if path.is_file():
                archive.write(path, name)
        for name in INCLUDE_DIRS:
            base = ROOT / name
            if not base.is_dir():
                continue
            for path in sorted(base.rglob("*")):
                if not path.is_file() or path == target or path.name.endswith(EXCLUDED_SUFFIXES):
                    continue
                archive.write(path, path.relative_to(ROOT).as_posix())

    print(target)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
