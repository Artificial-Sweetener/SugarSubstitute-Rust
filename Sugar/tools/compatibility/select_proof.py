#    SugarCubes - composable workflow units for ComfyUI
#    Copyright (C) 2026  Artificial Sweetener and contributors
#
#    This program is free software: you can redistribute it and/or modify
#    it under the terms of the GNU Affero General Public License as published by
#    the Free Software Foundation, either version 3 of the License, or
#    (at your option) any later version.
#
#    This program is distributed in the hope that it will be useful,
#    but WITHOUT ANY WARRANTY; without even the implied warranty of
#    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
#    GNU Affero General Public License for more details.
#
#    You should have received a copy of the GNU Affero General Public License
#    along with this program.  If not, see <https://www.gnu.org/licenses/>.
"""Print and record the installed-host proof a local change needs, as CI selects it.

Run ``python -m tools.compatibility.select_proof --output selection.json`` from the component, then pass
``--selection selection.json`` to ``python -m tools.compatibility.host`` for each host it names.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from tools.compatibility.impact import (
    ROOT,
    assess,
    changed_inputs,
    describe,
    selected_contracts,
)


def selection_record(base: str, candidate: str | None) -> tuple[dict[str, object], str]:
    """Return the stored selection and its explanation for a base and candidate."""
    impact = assess(changed_inputs(base, candidate, ROOT.parent))
    record: dict[str, object] = {
        "base": base,
        "candidate": candidate or "working tree",
        "complete": impact.complete,
        "representative": impact.representative,
        "host_proof": "required" if impact.contracts else "none",
        "selected_contracts": selected_contracts(impact) or None,
    }
    return record, describe(impact)


def main() -> None:
    """Select from the working tree by default, or between two commits."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="origin/main")
    parser.add_argument(
        "--candidate", help="Commit to compare; the working tree when omitted"
    )
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    record, explanation = selection_record(args.base, args.candidate)
    print(explanation)
    if args.output:
        args.output.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
