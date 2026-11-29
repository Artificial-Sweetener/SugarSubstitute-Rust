# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Artificial Sweetener and contributors
"""Build reviewed capture sources using explicit immutable local inputs, without running them."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from typing import NamedTuple
from repair_ninja import repair_output, RELATIVE_DRIVE
from verify_source import verify, regular

VS = Path(r"C:\Program Files\Microsoft Visual Studio\2022\Community")
MSVC = "14.43.34808"
SDK = "10.0.26100.0"


class Toolchain(NamedTuple):
    """The Visual Studio instance, its exact version, MSVC toolset and Windows SDK a build uses."""
    visual_studio: Path
    version: str
    msvc: str
    sdk: str

    @property
    def vcvars(self):
        """The toolset selector vcvarsall accepts: the MSVC major and minor version."""
        return ".".join(self.msvc.split(".")[:2])


REVIEWED = Toolchain(VS, "17.13.6", MSVC, SDK)
GN_SHA = "fa111680baf435088415ebedf4cdd41d07db8651c482d944c841e0f7d46ca580"
NINJA_SHA = "5e25e8fa872204e831e19e1eb73dbb7802ca97d339b89b22ae2ec0d0fb5fb352"


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify_environment(output, temporary, toolchain=REVIEWED):
    block = (output / "environment.amd64").read_text(encoding="utf-8").rstrip("\0")
    environment = dict(pair.split("=", 1) for pair in block.split("\0"))
    for variable in ("INCLUDE", "LIB"):
        if toolchain.msvc not in environment[variable] or toolchain.sdk not in environment[variable]:
            raise ValueError("Generated compiler environment escaped the reviewed versions")
    for variable in ("TEMP", "TMP"):
        if Path(environment[variable]).resolve() != temporary.resolve():
            raise ValueError("Generated compiler temporary output escaped D: artifacts")
    compiler = toolchain.visual_studio / "VC/Tools/MSVC" / toolchain.msvc / "bin/Hostx64/x64"
    if str(compiler).lower() not in environment["PATH"].lower():
        raise ValueError("Generated compiler executable path escaped the reviewed instance")


FINISHED_BUNDLE = Path(r"D:\SugarSubstitute-Rust\artifacts\k1\finished-native01")


def admitted_source(source, artifacts, bundle=FINISHED_BUNDLE):
    if artifacts.resolve().drive.upper() != "D:":
        raise ValueError("Build artifacts must remain on D:")
    if source.resolve().drive.upper() == "E:":
        return
    expected = bundle / "prepared/crashpad"
    if source.resolve() != expected.resolve() or artifacts.resolve() != (bundle / "native-build").resolve():
        raise ValueError("Bulk native source escaped the exact authenticated bundle root")
    for path in (bundle, bundle / "prepared", source, artifacts):
        regular(path)


def verify_same_drive_output(output, receipt):
    files = []
    for path in sorted(output.rglob("*.ninja")):
        regular(path)
        raw = path.read_bytes()
        if RELATIVE_DRIVE.search(raw.decode("utf-8")):
            raise ValueError("Unexpected relative drive in authenticated same-drive bundle")
        files.append({"file": path.relative_to(output).as_posix(), "sha256": hashlib.sha256(raw).hexdigest()})
    if not files:
        raise ValueError("Generated Ninja inventory is empty")
    receipt.write_text(json.dumps({"mode": "same-drive-no-rewrite", "files": files, "changes": []}, indent=2) + "\n", encoding="utf-8")


def run(source, artifacts, tools, jobs, parser_tests=False, finished_tests=False,
        toolchain=REVIEWED, bundle=FINISHED_BUNDLE):
    recipe_names = ("build_native.py", "prepare_source.py", "verify_source.py", "repair_ninja.py")
    recipe_hashes = {name: digest(Path(__file__).with_name(name)) for name in recipe_names}
    if sys.version_info[:2] != (3, 12):
        raise ValueError("The reviewed build requires explicit Python 3.12")
    admitted_source(source, artifacts, bundle)
    if digest(tools / "gn.exe") != GN_SHA or digest(tools / "ninja.exe") != NINJA_SHA:
        raise ValueError("Immutable GN/Ninja binary mismatch")
    compiler = toolchain.visual_studio / "VC/Tools/MSVC" / toolchain.msvc / "bin/Hostx64/x64/cl.exe"
    if not compiler.is_file():
        raise ValueError("Selected MSVC compiler is absent")
    vswhere = Path(os.environ["ProgramFiles(x86)"]) / "Microsoft Visual Studio/Installer/vswhere.exe"
    instances = json.loads(subprocess.check_output([
        str(vswhere), "-products", "*", "-version", "[17.0,18.0)", "-format", "json", "-utf8"],
        text=True, encoding="utf-8"))
    matching = [item for item in instances if Path(item["installationPath"]) == toolchain.visual_studio]
    if len(matching) != 1 or matching[0]["catalog"]["productDisplayVersion"] != toolchain.version:
        raise ValueError("Selected Visual Studio instance/version mismatch")
    temporary = artifacts / "temp"
    temporary.mkdir(parents=True, exist_ok=True)
    output = artifacts / "out-msvc-x64"
    output.mkdir(exist_ok=True)
    authored = Path(__file__).resolve().parents[2] / "native/crashpad"
    before_inventory = artifacts / "source-inventory-before.json"
    verify(source, authored, artifacts / "downloads", before_inventory)
    before_bytes = before_inventory.read_bytes()
    env = dict(os.environ, TEMP=str(temporary), TMP=str(temporary), PYTHONDONTWRITEBYTECODE="1",
               SUGAR_CRASHPAD_VS=str(toolchain.visual_studio), SUGAR_CRASHPAD_SDK=toolchain.sdk,
               SUGAR_CRASHPAD_VCVARS=toolchain.vcvars,
               PATH=str(tools) + os.pathsep + os.environ["PATH"])
    arguments = 'is_debug=false target_cpu="x64" mini_chromium_is_clang=false win_toolchain_path="' + toolchain.visual_studio.as_posix() + '"'
    commands = [[str(tools / "gn.exe"), "gen", str(output), "--root=" + str(source),
                 "--root-target=//sugarsubstitute", "--script-executable=" + sys.executable, "--args=" + arguments],
                [str(tools / "ninja.exe"), "-C", str(output), "-j", str(jobs), "capture_bundle"]]
    if parser_tests:
        commands[1].append("finished_parser_tests")
    if finished_tests:
        commands[1].append("finished_owner_tests")
    for index, command in enumerate(commands):
        if index == 1:
            verify_environment(output, temporary, toolchain)
            if source.resolve().drive.upper() == "E:":
                repair_output(source, output, artifacts / "generated-ninja-repair.json")
            else:
                verify_same_drive_output(output, artifacts / "generated-ninja-repair.json")
        with (artifacts / f"build-{index}.log").open("w", encoding="utf-8") as log:
            result = subprocess.run(command, cwd=source, env=env, stdout=log, stderr=subprocess.STDOUT)
        if result.returncode:
            raise RuntimeError(f"Reviewed native build step {index} failed ({result.returncode})")
    verify_environment(output, temporary, toolchain)
    after_inventory = artifacts / "source-inventory-after.json"
    verify(source, authored, artifacts / "downloads", after_inventory)
    if before_bytes != after_inventory.read_bytes():
        raise ValueError("Reviewed build inputs changed during compilation")
    if recipe_hashes != {name: digest(Path(__file__).with_name(name)) for name in recipe_names}:
        raise ValueError("Reviewed build recipe changed during compilation")
    files = [output / name for name in ("crashpad_handler.exe", "crashpad_handler.pdb",
                                        "sugarsubstitute_crashpad_client.dll", "sugarsubstitute_crashpad_client.pdb",
                                        "crashpad_wer.dll", "crashpad_wer.pdb")]
    if not all(path.is_file() for path in files):
        raise ValueError("Exact capture runtime and matching symbol outputs are incomplete")
    parser_files = [output / name for name in (
        "bounded_metadata_tests.exe", "bounded_metadata_tests.pdb",
        "incident_bridge_tests.exe", "incident_bridge_tests.pdb")] if parser_tests else []
    if not all(path.is_file() for path in parser_files):
        raise ValueError("Selected parser test outputs are incomplete")
    finished_files = [output / name for name in (
        "finished_report_tests.exe", "finished_report_tests.pdb", "finished_windows_tests.exe", "finished_windows_tests.pdb")] if finished_tests else []
    if not all(path.is_file() for path in finished_files):
        raise ValueError("Selected finished owner outputs are incomplete")
    receipt = {"commands": commands, "finished_tests_selected": finished_tests, "finished_tests_executed": False,
               "finished_test_files": [{"name": path.name, "bytes": path.stat().st_size, "sha256": digest(path)} for path in sorted(finished_files)], "python": sys.executable, "visual_studio": matching[0]["catalog"]["productDisplayVersion"],
               "visual_studio_path": str(toolchain.visual_studio), "msvc": toolchain.msvc, "sdk": toolchain.sdk, "gn_sha256": GN_SHA, "ninja_sha256": NINJA_SHA,
               "source_inventory_before_sha256": digest(before_inventory),
               "source_inventory_after_sha256": digest(after_inventory),
               "recipe_sha256": recipe_hashes,
               "parser_tests_selected": parser_tests, "parser_tests_executed": False,
               "parser_test_files": [{"name": path.name, "bytes": path.stat().st_size, "sha256": digest(path)} for path in sorted(parser_files)],
               "runtime_executed": False, "files": [{"name": path.name, "bytes": path.stat().st_size, "sha256": digest(path)} for path in sorted(files)]}
    (artifacts / "build-receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--artifacts", required=True, type=Path)
    parser.add_argument("--tools", required=True, type=Path)
    parser.add_argument("--jobs", type=int, default=4, choices=range(1, 9))
    parser.add_argument("--parser-tests", action="store_true", help="Build both deterministic parser test executables without running them")
    parser.add_argument("--finished-tests", action="store_true", help="Build deterministic finished owner and native file-port fixtures without running them")
    parser.add_argument("--bundle-root", type=Path, default=FINISHED_BUNDLE,
                        help="Authenticated bundle holding prepared/crashpad and native-build when the source is not on E:")
    parser.add_argument("--visual-studio", type=Path, default=REVIEWED.visual_studio, help="Selected Visual Studio 2022 installation path")
    parser.add_argument("--visual-studio-version", default=REVIEWED.version, help="Exact product version of that instance")
    parser.add_argument("--msvc", default=REVIEWED.msvc, help="Exact MSVC toolset version inside that instance")
    parser.add_argument("--sdk", default=REVIEWED.sdk, help="Exact Windows SDK version")
    args = parser.parse_args()
    toolchain = Toolchain(args.visual_studio, args.visual_studio_version, args.msvc, args.sdk)
    run(args.source, args.artifacts, args.tools, args.jobs, args.parser_tests, args.finished_tests,
        toolchain, args.bundle_root)
