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
"""Prove the incident path for deliberate presentation and module-export regressions."""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from report import summarize

ROOT = Path(__file__).resolve().parents[2]


def inject_fault(frontend: Path, fault: str) -> tuple[str, str, tuple[str, ...]]:
    """Apply one upstream-only change and name the live behavior and evidence it must produce."""
    if fault == "module-export":
        shim = frontend / "scripts/ui.js"
        text = shim.read_text(encoding="utf-8")
        original = "export const $el ="
        if text.count(original) != 1:
            raise ValueError(
                "Expected the pinned frontend to expose a single $el export"
            )
        shim.write_text(text.replace(original, "const $el ="), encoding="utf-8")
        return (
            "deliberate-missing-export",
            "installed frontend modules expose",
            ("/scripts/ui.js#$el", "missing export", "ComfyDialogElement.ts"),
        )
    index = frontend / "index.html"
    text = index.read_text(encoding="utf-8")
    if "</head>" not in text:
        raise ValueError(
            "Cannot apply the simulated upstream stylesheet to this frontend"
        )
    outcome: tuple[str, str, tuple[str, ...]]
    if fault == "theme-role":
        rule = 'html[data-sc-visual-style="fluent"] .lg-node[data-node-id="1"]{--sc-motion-fast:471ms!important}'
        outcome = (
            "deliberate-theme-role",
            "fluent native node survives",
            ("--sc-motion-fast", "150ms", "471ms"),
        )
    else:
        rule = "[data-sc-substitute-toolbar-line]{min-height:52px!important}"
        outcome = ("deliberate-52px", "44px toolbar", ("44px", "52px"))
    index.write_text(
        text.replace("</head>", f"<style>{rule}</style></head>", 1), encoding="utf-8"
    )
    return outcome


def main() -> int:
    """Compare the working installed host with a disposable frontend containing one injected fault."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--comfy", type=Path, required=True)
    parser.add_argument("--python", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--fault", choices=("toolbar", "module-export", "theme-role"), default="toolbar"
    )
    args = parser.parse_args()
    evidence = args.output.resolve()
    evidence.mkdir(parents=True, exist_ok=False)
    interpreter = args.python.resolve()
    static = subprocess.check_output(
        [
            str(interpreter),
            "-c",
            "import importlib.util as u; print(u.find_spec('comfyui_frontend_package').submodule_search_locations[0])",
        ],
        text=True,
        timeout=30,
    ).strip()
    with tempfile.TemporaryDirectory(
        dir=evidence.parent, prefix="frontend-drill-"
    ) as temp:
        frontend = Path(temp) / "frontend"
        shutil.copytree(Path(static) / "static", frontend)
        broken, scenario, expected = inject_fault(frontend, args.fault)
        matrix = []
        for name in ["control", broken]:
            target = evidence / name
            override = ["--frontend-root", str(frontend)] if name != "control" else []
            run = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "tools.compatibility.host",
                    "--comfy",
                    str(args.comfy.resolve()),
                    "--python",
                    str(interpreter),
                    "--output",
                    str(target),
                    *override,
                    "--",
                    "--project",
                    "chromium",
                    "--grep",
                    scenario,
                ],
                cwd=ROOT / "Sugar",
                check=False,
                timeout=800,
            )
            versions = json.loads(
                (target / "versions.json").read_text(encoding="utf-8")
            )
            matrix.append({"name": name, **versions})
            if (run.returncode == 0) != (name == "control"):
                raise RuntimeError(
                    f"Unexpected {name} exit {run.returncode}; inspect {target}"
                )
    if args.fault in {"module-export", "theme-role"}:
        subprocess.run(
            [
                sys.executable,
                "-m",
                "tools.compatibility.inventory",
                "--output",
                str(evidence / "control/touch-points.json"),
            ],
            cwd=ROOT / "Sugar",
            check=True,
        )
    body, failed, complete = summarize({"include": matrix}, evidence, evidence.as_uri())
    (evidence / "alert.md").write_text(body, encoding="utf-8")
    if not (
        complete
        and failed
        and "New divergence" in body
        and all(detail in body for detail in expected)
    ):
        raise RuntimeError(
            f"The alert did not identify the injected {args.fault} change: {expected}"
        )
    if args.fault == "module-export":
        changes = json.loads(
            (evidence / broken / "native-member-changes.json").read_bytes()
        )["chromium"]
        binding = next(row for row in changes if row["member"] == "/scripts/ui.js#$el")
        if (
            binding["candidate"]
            or binding.get("controlKind") != "function"
            or not any(
                site["source"].endswith("/ComfyDialogElement.ts") and site["lines"]
                for site in binding["consumers"]
            )
            or not binding.get("repairs")
            or "### Historical behavior and repair fixtures" in body
        ):
            raise RuntimeError("The missing export has no precise repair evidence")
    if args.fault == "theme-role":
        changes = json.loads(
            (evidence / broken / "theme-role-changes.json").read_bytes()
        )
        roles = [row for row in changes if row["role"] == "--sc-motion-fast"]
        if {row["phase"] for row in roles} != {"mounted", "remounted"}:
            raise RuntimeError(
                "The incident must retain the initial and remounted theme divergence"
            )
        for role in roles:
            if (role["expected"], role["actual"]) != ("150ms", "471ms") or not any(
                "/FluentThemeTokens.ts:" in site for site in role["providerLocations"]
            ):
                raise RuntimeError(
                    "The theme role has no measured values or Fluent provider location"
                )
            if not any(
                row["value"] == "471ms"
                and row["priority"] == "important"
                and row["sheet"]
                and row["rule"]
                and 0 in row["matches"]
                and '.lg-node[data-node-id="1"]' in row["selector"]
                for row in role["matchingDeclarations"]
            ):
                raise RuntimeError(
                    "The incident did not locate the injected CSS rule on the measured node"
                )
    print(f"Confirmed {args.fault} incident: {evidence / 'alert.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
