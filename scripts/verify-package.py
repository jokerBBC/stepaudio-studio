from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import json
import os
import shutil
import subprocess


root = Path(__file__).resolve().parents[1]
version = json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]
archive_path = root / "releases" / f"stepaudio-studio-{version}.zip"
if not archive_path.is_file():
    raise SystemExit(f"Package not found: {archive_path}")

forbidden_parts = {"node_modules", ".git", ".env", "credentials.json", "test", "src"}
with ZipFile(archive_path) as archive:
    names = archive.namelist()
    if "step.plugin.json" not in names:
        raise SystemExit("Missing step.plugin.json")
    if "web/dist/index.html" not in names:
        raise SystemExit("Missing web/dist/index.html")
    if archive.testzip() is not None:
        raise SystemExit("Archive CRC check failed")
    for name in names:
        parts = set(Path(name).parts)
        if "\\" in name or name.startswith("/") or ".." in Path(name).parts:
            raise SystemExit(f"Unsafe ZIP entry: {name}")
        if parts & forbidden_parts:
            raise SystemExit(f"Forbidden ZIP entry: {name}")
        if Path(name).suffix.lower() in {".mp3", ".wav", ".flac", ".opus", ".pcm"}:
            raise SystemExit(f"Generated audio found in package: {name}")

node = shutil.which("node")
if not node:
    raise SystemExit("Node.js executable not found")

with TemporaryDirectory(prefix="stepaudio-package-") as temporary:
    extracted = Path(temporary) / "stepaudio-studio"
    with ZipFile(archive_path) as archive:
        archive.extractall(extracted)
    env = os.environ.copy()
    env["STEPAUDIO_SMOKE_ROOT"] = str(extracted)
    env.pop("STEPAUDIO_CONFIG_PATH", None)
    env.pop("STEPAUDIO_API_KEY", None)
    for script in ["scripts/smoke-mcp.mjs", "scripts/smoke-webui.mjs"]:
        subprocess.run([node, str(root / script)], cwd=root, env=env, check=True)

print(f"Clean package verification passed: {archive_path}")
