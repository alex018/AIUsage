"""Package only runtime files, with an unpacked folder ready for Chrome."""
import json
from pathlib import Path
import shutil
import zipfile

ROOT = Path(__file__).resolve().parents[1]
manifest = json.loads((ROOT / "manifest.json").read_text())
name = f"AIUsage-Chrome-{manifest['version']}"
output = ROOT / "build" / name
output.mkdir(parents=True, exist_ok=True)
files = [ROOT / filename for filename in ["manifest.json", "popup.html", "popup.css", "README.md"]]
files += sorted((ROOT / "src").glob("*.js")) + sorted((ROOT / "icons").glob("*.png"))
expected = {path.relative_to(ROOT) for path in files} | {Path("LICENSE")}
for old in output.rglob("*"):
    if old.is_file() and old.relative_to(output) not in expected:
        old.unlink()
for source in files:
    target = output / source.relative_to(ROOT)
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
shutil.copyfile(ROOT.parent / "LICENSE", output / "LICENSE")
archive = ROOT / "build" / f"{name}.zip"
with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as package:
    for relative in sorted(expected):
        package.write(output / relative, relative.as_posix())
with zipfile.ZipFile(archive) as package:
    assert package.testzip() is None
    assert "manifest.json" in package.namelist()
    assert not any("tests/" in item or "node_modules/" in item for item in package.namelist())
print(f"Unpacked extension: {output}")
print(f"ZIP: {archive} ({archive.stat().st_size:,} bytes)")
