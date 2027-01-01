from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
import json
import re
import sys

if "--help" in sys.argv:
    print("Usage: python scripts/package.py")
    raise SystemExit(0)


root = Path(__file__).resolve().parents[1]
version = json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]
output_dir = root / "releases"
output_dir.mkdir(parents=True, exist_ok=True)
output = output_dir / f"stepaudio-studio-{version}.zip"

required = [
    root / "step.plugin.json",
    root / "README.md",
    root / "THIRD_PARTY_NOTICES.md",
    root / "dist" / "mcp" / "server.mjs",
    root / "dist" / "webui" / "server.mjs",
    root / "data" / "voices.json",
]
if not (root / "web" / "dist" / "index.html").is_file():
    raise ValueError("Missing web/dist/index.html; run npm run build before packaging")
for directory in [root / "web" / "dist", root / "skills", root / "commands"]:
    required.extend(sorted(path for path in directory.rglob("*") if path.is_file()))

files: list[tuple[Path, str]] = []
seen: set[str] = set()
for path in required:
    resolved = path.resolve(strict=True)
    if resolved != path or not path.is_file():
        raise ValueError(f"Not a portable regular file: {path}")
    name = path.relative_to(root).as_posix()
    folded = name.casefold()
    if "\\" in name or name.startswith("/") or ".." in Path(name).parts or folded in seen:
        raise ValueError(f"Unsafe or duplicate ZIP entry: {name}")
    if any(part in {"node_modules", ".env", "credentials.json", ".git"} for part in Path(name).parts):
        raise ValueError(f"Forbidden package entry: {name}")
    seen.add(folded)
    files.append((path, name))

manifest = json.loads((root / "step.plugin.json").read_text(encoding="utf-8"))
if manifest.get("id") != "stepaudio-studio" or manifest.get("version") != version:
    raise ValueError("Manifest id/version does not match package metadata")
if "STEPFUN_API_KEY" in json.dumps(manifest):
    raise ValueError("Manifest must not declare STEPFUN_API_KEY")
for declared in manifest.get("skills", []) + manifest.get("commands", []):
    if not (root / declared).is_dir():
        raise ValueError(f"Declared path does not exist: {declared}")
for server in manifest.get("mcpServers", {}).values():
    for argument in server.get("args", []):
        target = (root / argument).resolve()
        if not target.is_file() or not target.is_relative_to(root):
            raise ValueError(f"MCP argument target does not exist: {argument}")

for path, name in files:
    if path.suffix.lower() in {".md", ".json", ".mjs", ".js", ".html", ".css", ".txt"}:
        text = path.read_text(encoding="utf-8")
        if str(root) in text or str(root).replace("/", "\\") in text:
            raise ValueError(f"Local absolute path found in package file: {name}")

expected = [(path.read_bytes(), name) for path, name in files]


def comparable(path: Path, data: bytes) -> bytes:
    if path.suffix.lower() in {".md", ".json", ".mjs", ".js", ".html", ".css", ".txt"}:
        return data.replace(b"\r\n", b"\n")
    return data


if sum(len(data) for data, _ in expected) > 64 * 1024 * 1024 or len(expected) > 6000:
    raise ValueError("Expanded package exceeds plugin limits")

if output.exists():
    with ZipFile(output) as archive:
        stored = archive.namelist()
        if stored != [name for _, name in expected] or archive.testzip() is not None:
            raise ValueError("Existing archive is stale or corrupt; remove it before packaging")
        expected_by_name = {name: data for data, name in expected}
        for path, name in files:
            if comparable(path, archive.read(name)) != comparable(path, expected_by_name[name]):
                raise ValueError("Existing archive content differs; remove it before packaging")
    print(f"Package already up to date: {output}")
    raise SystemExit(0)

with ZipFile(output, "x", compression=ZIP_DEFLATED, allowZip64=False) as archive:
    for data, name in expected:
        archive.writestr(name, data)

with ZipFile(output) as archive:
    stored = archive.namelist()
    if stored != [name for _, name in expected] or archive.testzip() is not None:
        raise ValueError("Archive entries or CRC do not match the expected package")
    if "step.plugin.json" not in stored:
        raise ValueError("Archive is missing step.plugin.json")

if output.stat().st_size > 32 * 1024 * 1024:
    raise ValueError("Archive exceeds upload limit")

print(f"Created and inspected: {output}")
print(f"Entries: {len(expected)}; bytes: {output.stat().st_size}")
