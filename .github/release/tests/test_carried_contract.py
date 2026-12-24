"""A desktop release keeps the released contract of the pack archive it carries."""

import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

REPOSITORY = Path(__file__).resolve().parents[3]
SCRIPT = REPOSITORY / ".github/release/carried_contract.py"
CONTRACTS = REPOSITORY / "Sugar/integrations/contracts"

SCHEMA = {"$id": "https://example.test/schemas/thing/v1", "type": "object", "required": ["a"]}
RELEASED = {
    "schemas": [{"file": "thing.schema.json", "id": SCHEMA["$id"], "sha256": "11" * 32}],
    "capabilities": [{"name": "thing.does", "meaning": "The thing does it."}],
}


class CarriedContractTest(unittest.TestCase):
    def check(self, commit: dict[str, object], schema: object = SCHEMA, drop: bool = False):
        """Compare an archive released with RELEASED and SCHEMA against a commit's contract."""
        with tempfile.TemporaryDirectory() as folder:
            archive = Path(folder) / "SugarCubes-1.2.3.zip"
            with zipfile.ZipFile(archive, "w") as pack:
                pack.writestr("integrations/contracts/released.json", json.dumps(RELEASED))
                pack.writestr("integrations/contracts/thing.schema.json", json.dumps(SCHEMA))
            contracts = Path(folder) / "contracts"
            contracts.mkdir()
            (contracts / "released.json").write_text(json.dumps(commit), encoding="utf-8")
            if not drop:
                (contracts / "thing.schema.json").write_text(
                    json.dumps(schema, indent=4), encoding="utf-8"
                )
            return subprocess.run(
                [sys.executable, str(SCRIPT), str(archive), str(contracts)],
                text=True,
                capture_output=True,
            )

    def test_a_commit_that_only_adds_to_the_released_contract_passes(self):
        later = {
            "schemas": [
                *RELEASED["schemas"],
                {"file": "thing-v2.schema.json", "id": "https://example.test/schemas/thing/v2", "sha256": "22" * 32},
            ],
            "capabilities": [*RELEASED["capabilities"], {"name": "thing.more", "meaning": "More."}],
        }
        result = self.check(later)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("SugarCubes-1.2.3.zip", result.stdout)

    def test_a_dropped_changed_or_rerecorded_schema_is_named(self):
        unrecorded = {**RELEASED, "schemas": []}
        rerecorded = {**RELEASED, "schemas": [{**RELEASED["schemas"][0], "sha256": "33" * 32}]}
        changed = {**SCHEMA, "required": []}
        for result in (
            self.check(unrecorded),
            self.check(rerecorded),
            self.check(RELEASED, schema=changed),
            self.check(RELEASED, drop=True),
        ):
            self.assertEqual(result.returncode, 1, result.stdout)
            self.assertIn("https://example.test/schemas/thing/v1", result.stdout)

    def test_a_capability_that_changed_meaning_or_went_away_is_named(self):
        for capabilities in ([], [{"name": "thing.does", "meaning": "The thing does otherwise."}]):
            result = self.check({**RELEASED, "capabilities": capabilities})
            self.assertEqual(result.returncode, 1, result.stdout)
            self.assertIn("capability thing.does", result.stdout)

    def test_the_tree_keeps_its_own_released_contract(self):
        """An archive of this tree's own contract folder is carried without a fault."""
        with tempfile.TemporaryDirectory() as folder:
            archive = Path(folder) / "SugarCubes-0.0.0.zip"
            with zipfile.ZipFile(archive, "w") as pack:
                for file in CONTRACTS.glob("*.json"):
                    pack.write(file, f"integrations/contracts/{file.name}")
            result = subprocess.run(
                [sys.executable, str(SCRIPT), str(archive), str(CONTRACTS)],
                text=True,
                capture_output=True,
            )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
