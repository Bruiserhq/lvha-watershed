"""Package only the public watershed skill files, with stable timestamps."""
import argparse
import io
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
target = root / "public/watershed-map.zip"
files = (
    "SKILL.md", "agents/openai.yaml", "assets/relief.html",
    "references/data.md", "references/evac.md", "references/ui.md",
    "scripts/build_radius.py", "scripts/requirements.txt", "scripts/test_radius.py",
)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
sources = {f"watershed-map/{name}": (root / "skill/watershed-map" / name).read_bytes()
           for name in files}
if args.check:
    with ZipFile(target) as archive:
        if sorted(archive.namelist()) != sorted(sources) or any(
            archive.read(name) != content for name, content in sources.items()
        ):
            raise SystemExit("Rebuild the ZIP with python3 build/package_skill.py")
else:
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        for name, content in sources.items():
            archive.writestr(ZipInfo(name), content, compress_type=ZIP_DEFLATED)
    target.write_bytes(buffer.getvalue())
print(f"{target.name} contains {len(files)} files")
