"""Require a commit to keep the released contract of the SugarCubes archive its desktop package carries.

A SugarSubstitute package carries SugarCubes as the archive released under the version the
released commit declares. That archive can be older than the commit. Every protocol schema and
capability the archive was released with must still be in the commit's shared contract with the
same meaning, so the host built from the commit serves the pack it ships. Formatting is not a
change; a schema's parsed value is what is compared.
"""

from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

CONTRACTS = "integrations/contracts"


def lost(archive: Path, contracts: Path) -> list[str]:
    """Name each released schema or capability of the archive that the commit changed or dropped."""
    current = json.loads((contracts / "released.json").read_text(encoding="utf-8"))
    schemas = {entry["id"]: entry for entry in current["schemas"]}
    meanings = {entry["name"]: entry["meaning"] for entry in current["capabilities"]}
    faults: list[str] = []
    with zipfile.ZipFile(archive) as pack:
        carried = json.loads(pack.read(f"{CONTRACTS}/released.json"))
        for entry in carried["schemas"]:
            kept = schemas.get(entry["id"])
            if kept is None or kept["sha256"] != entry["sha256"]:
                faults.append(f"{entry['id']} is not recorded as the pack released it")
                continue
            file = contracts / kept["file"]
            released = json.loads(pack.read(f"{CONTRACTS}/{entry['file']}"))
            if not file.is_file() or json.loads(file.read_text(encoding="utf-8")) != released:
                faults.append(f"{entry['id']} differs from the schema the pack was released with")
        for entry in carried["capabilities"]:
            if meanings.get(entry["name"]) != entry["meaning"]:
                faults.append(f"capability {entry['name']} no longer means what the pack released")
    return faults


def main(arguments: list[str]) -> int:
    archive, contracts = (Path(argument) for argument in arguments)
    faults = lost(archive, contracts)
    for fault in faults:
        print(f"::error::The carried SugarCubes archive needs a contract this commit lacks: {fault}")
    if not faults:
        print(f"This commit keeps every protocol and capability {archive.name} was released with.")
    return 1 if faults else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
