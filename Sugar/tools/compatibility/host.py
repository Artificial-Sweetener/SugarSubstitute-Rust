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
"""Run the release compatibility probes in an isolated ComfyUI host."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from http.client import HTTPException
from math import prod
from pathlib import Path
from typing import Iterator
from urllib.error import URLError
from urllib.request import urlopen

SUGAR = Path(__file__).resolve().parents[2]


def seed_catalog_history(catalog: Path) -> None:
    """Give the disposable installed Cube a real historical revision for its native version menu."""
    current = catalog / "Compatibility.cube"
    content = current.read_bytes()
    old = json.loads(content)
    old["version"] = "0.9.0"
    old["description"] = "Historical compatibility swatch."
    git(catalog, "init", "--quiet")
    try:
        current.write_text(json.dumps(old), encoding="utf-8")
        git(catalog, "add", "--", current.name)
        git(
            catalog,
            "-c",
            "user.name=SugarCubes compatibility",
            "-c",
            "user.email=compatibility@localhost",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.hooksPath=" + str(catalog / ".git" / "empty-hooks"),
            "commit",
            "--quiet",
            "-m",
            "Record the historical swatch",
        )
    finally:
        current.write_bytes(content)


def git(root: Path, *arguments: str) -> str:
    """Read the source identity or Git's list of distributable source files."""
    return subprocess.check_output(
        ["git", "-C", str(root), *arguments], encoding="utf-8"
    )


def write_shape_checkpoint(path: Path, shapes: dict[str, list[int]]) -> None:
    """Seed a small valid safetensors file whose stored dimensions exercise the native classifier."""
    tensors = {}
    offset = 0
    for name, shape in shapes.items():
        end = offset + 4 * prod(shape)
        tensors[name] = {"dtype": "F32", "shape": shape, "data_offsets": [offset, end]}
        offset = end
    header = json.dumps(tensors).encode()
    header += b" " * (-len(header) % 8)
    path.write_bytes(len(header).to_bytes(8, "little") + header + bytes(offset))


def checkout_files(
    source: Path, *, working: bool, paths: tuple[str, ...] = (".",)
) -> list[str]:
    """Enumerate the exact files of a checkout using Git's ignore rules."""
    options = ["--others", "--exclude-standard"] if working else []
    files = git(source, "ls-files", "--cached", *options, "-z", "--", *paths)
    return sorted(
        name for name in set(files.split("\x00")) if name and (source / name).is_file()
    )


def file_stamp(name: str, content: bytes) -> bytes:
    """Include both the relative name and contents in an installation or suite fingerprint."""
    return name.encode() + b"\0" + hashlib.sha256(content).digest()


def install_pack(
    source: Path, target: Path, suite: Path, suite_target: Path | None = None
) -> dict[str, str]:
    """Install the selected product verbatim and identify the harness that actually drives it."""
    product_hash = hashlib.sha256()
    packaged_suite = hashlib.sha256()
    suite_dirs = ("tests", "scripts", "tools")
    for name in checkout_files(source, working=True):
        content = (source / name).read_bytes()
        dest = target / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(content)
        digest = (
            packaged_suite if name.partition("/")[0] in suite_dirs else product_hash
        )
        digest.update(file_stamp(name, content))
    harness_product, actual_suite = product_hash, packaged_suite
    if source != suite:
        # A scenario can import an assertion helper from the frontend, and the runner reads root configuration.
        harness_product, actual_suite = hashlib.sha256(), hashlib.sha256()
        for name in checkout_files(suite, working=True):
            digest = (
                actual_suite
                if name.partition("/")[0] in suite_dirs
                else harness_product
            )
            content = (suite / name).read_bytes()
            if suite_target is not None:
                destination = suite_target / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(content)
            digest.update(file_stamp(name, content))
    return {
        "product": product_hash.hexdigest(),
        "suite": actual_suite.hexdigest(),
        "packaged_suite": packaged_suite.hexdigest(),
        "harness_product": harness_product.hexdigest(),
    }


def installed_suite(scratch: Path, pack_source: Path) -> Path:
    """The unchanged test checkout driving this host, including fixtures imported by browser workers."""
    if pack_source == SUGAR:
        return scratch / "profile" / "custom_nodes" / "SugarCubes"
    return scratch / "harness"


def share_node_dependencies(suite: Path) -> None:
    """Resolve Node dependencies from the existing installation without copying them into artifacts."""
    dependencies = SUGAR / "node_modules"
    link = suite / "node_modules"
    if os.name == "nt":
        import _winapi

        _winapi.CreateJunction(str(dependencies), str(link))
    else:
        link.symlink_to(dependencies, target_is_directory=True)


def loopback_port() -> int:
    """Select a local TCP port for this private Comfy instance."""
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return int(listener.getsockname()[1])


def wait_for_host(process: subprocess.Popen[bytes], address: str) -> None:
    """Wait for the launched core to answer, including transient malformed HTTP during startup."""
    deadline = time.monotonic() + 600
    retry_interval = 0.1
    last_response = "no HTTP response"
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Host exited with {process.returncode}; see comfy.log")
        try:
            with urlopen(
                f"{address}/system_stats",
                timeout=min(2.0, max(0.1, deadline - time.monotonic())),
            ) as response:
                stats = json.load(response)
            if isinstance(stats, dict) and "system" in stats:
                return
            last_response = "JSON response lacked the Comfy system field"
        except (URLError, TimeoutError, HTTPException) as error:
            last_response = f"{type(error).__name__}: {error}"
        try:
            process.wait(timeout=retry_interval)
        except subprocess.TimeoutExpired:
            retry_interval = min(retry_interval * 2, 1.0)
    raise TimeoutError(
        f"Host did not publish system_stats within 600 seconds. Last response: {last_response}"
    )


@contextmanager
def running_host(
    checkout: Path,
    python: Path,
    scratch: Path,
    evidence: Path,
    frontend_root: Path | None = None,
    *,
    pack_source: Path = SUGAR,
    enable_manager: bool = False,
) -> Iterator[str]:
    """Wait for this specific CPU host, preserving its log through probe or setup failures."""
    core = scratch / "comfy"
    base = scratch / "profile"
    for name in checkout_files(checkout, working=False):
        destination = core / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(checkout / name, destination)
    # The saved installation preference must take effect before Comfy registers loaders.
    from sugarcubes_model_roots.store import ModelRootStore

    model_root = scratch / "compatibility-models"
    ModelRootStore(base).save(model_root)
    checkpoints = model_root / "checkpoints"
    checkpoints.mkdir(parents=True, exist_ok=True)
    write_shape_checkpoint(
        checkpoints / "compatibility-catalog-only.safetensors", {"sample": [1]}
    )
    write_shape_checkpoint(
        checkpoints / "compatibility-sd3.safetensors",
        {
            "joint_blocks.0.context_block.attn.qkv.weight": [1],
            "x_embedder.proj.weight": [64, 16, 1, 1],
        },
    )
    # The two checkpoint choices share a basename and have independently identifiable contents.
    extra = scratch / "extra-models"
    for directory, channels in ((checkpoints / "active", 4), (extra / "secondary", 8)):
        directory.mkdir(parents=True)
        write_shape_checkpoint(
            directory / "same-name.safetensors", {"sample": [channels]}
        )
    extra_config = scratch / "extra_model_paths.yaml"
    extra_config.write_text(
        "compatibility:\n  checkpoints: " + json.dumps(extra.as_posix()) + "\n",
        encoding="utf-8",
    )
    # Diffusers SD1.5 describes six cross-attention blocks followed by two plain residual blocks.
    diffusers_shapes = {
        "conv_in.weight": [320, 4, 1, 1],
        "down_blocks.3.resnets.0.conv1.weight": [1],
        "down_blocks.3.resnets.1.conv1.weight": [1],
    }
    for block in range(3):
        for attention in range(2):
            name = f"down_blocks.{block}.attentions.{attention}.transformer_blocks.0.attn2.to_k.weight"
            diffusers_shapes[name] = [1, 768]
    write_shape_checkpoint(checkpoints / "diffusers-only.safetensors", diffusers_shapes)
    pack = base / "custom_nodes" / "SugarCubes"
    suite = installed_suite(scratch, pack_source)
    digests = install_pack(pack_source, pack, SUGAR, suite)
    (evidence / "pack-source.json").write_text(
        json.dumps(digests, indent=2), encoding="utf-8"
    )
    catalog = pack / ".sugarcubes" / "Artificial-Sweetener" / "Base-Cubes"
    catalog.mkdir(parents=True)
    for fixture in (suite / "tests/comfy_contract/support").glob("*.cube"):
        shutil.copyfile(fixture, catalog / fixture.name)
    seed_catalog_history(catalog)
    observer = base / "custom_nodes" / "SugarCompatibilityObserver"
    observer.mkdir()
    shutil.copyfile(
        suite / "tests/comfy_contract/support/host_observer.py",
        observer / "__init__.py",
    )
    shutil.copyfile(suite / "tests/support/no_progress.py", observer / "no_progress.py")
    for resource in (
        "host_protocol_binding.py",
        "host_route_resolution.py",
        "host_mesh_fixture.py",
        "host_queue_fixture.py",
        "host_library_source.py",
        "host_monitoring.py",
        "backend-call-forms.json",
    ):
        shutil.copyfile(
            suite / "tests/comfy_contract/support" / resource, observer / resource
        )
    port = loopback_port()
    address = f"http://127.0.0.1:{port}"
    args = [
        str(python),
        "-u",
        str(core / "main.py"),
        "--cpu",
        "--listen",
        "127.0.0.1",
        "--database-url",
        f"sqlite:///{(base / 'comfy.db').as_posix()}",
        "--port",
        str(port),
        "--base-directory",
        str(base),
        "--extra-model-paths-config",
        str(extra_config),
        "--disable-auto-launch",
        "--disable-all-custom-nodes",
        "--whitelist-custom-nodes",
        "SugarCubes",
        "SugarCompatibilityObserver",
    ]
    if enable_manager and (core / "manager_requirements.txt").is_file():
        manager = base / "user" / "__manager"
        manager.mkdir(parents=True, exist_ok=True)
        (manager / "config.ini").write_text(
            "[default]\nnetwork_mode = offline\n", encoding="utf-8"
        )
        args.append("--enable-manager")
    if frontend_root:
        args.extend(["--front-end-root", str(frontend_root.resolve())])
    with (evidence / "comfy.log").open("w", encoding="utf-8") as log:
        environment = {
            **os.environ,
            "TEMP": str(scratch),
            "TMP": str(scratch),
            "TMPDIR": str(scratch),
        }
        for secret in ("GH_TOKEN", "GITHUB_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_TOKEN"):
            environment.pop(secret, None)
        process = subprocess.Popen(
            args, cwd=core, stdout=log, stderr=subprocess.STDOUT, env=environment
        )
        try:
            wait_for_host(process, address)
            yield address
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait()


def main() -> int:
    """Run the same normal entry point against a development checkout or release."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--comfy", type=Path, required=True)
    parser.add_argument("--python", type=Path, required=True)
    parser.add_argument(
        "--pack",
        type=Path,
        default=SUGAR,
        help="Install the SugarCubes product from this checkout while running this harness and its fixtures",
    )
    parser.add_argument(
        "--frontend-root", type=Path, help="Serve an explicitly supplied built frontend"
    )
    parser.add_argument(
        "--with-manager",
        action="store_true",
        help="Enable the release-pinned Manager in the disposable host",
    )
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--test-timeout",
        type=int,
        default=3600,
        help="Maximum total seconds for browser scenarios",
    )
    parser.add_argument(
        "--start-gate",
        type=Path,
        help="Folder shared by hosts started together: this host marks itself ready there once"
        " its server answers, and runs its scenarios when the folder holds a file named go.",
    )
    parser.add_argument(
        "--selection",
        type=Path,
        help="Run only the contracts a selection from tools.compatibility.select_proof names",
    )
    parser.add_argument("playwright_args", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.test_timeout < 1:
        parser.error("--test-timeout must be a positive number of seconds")
    selected: dict[str, str] | None = None
    if args.selection:
        chosen = json.loads(args.selection.read_text(encoding="utf-8"))
        if chosen["host_proof"] == "none":
            parser.error("The selection needs no installed-host proof")
        selected = chosen["selected_contracts"]
    pack_source = args.pack.resolve()
    if (
        not (pack_source / "__init__.py").is_file()
        or not (pack_source / "sugarcubes").is_dir()
    ):
        parser.error("--pack must name the SugarCubes component directory")
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    checkout, python = args.comfy.resolve(), args.python.resolve()
    frontend = subprocess.check_output(
        [
            str(python),
            "-c",
            "from importlib.metadata import version;print(version('comfyui-frontend-package'))",
        ],
        text=True,
    ).strip()
    identity = {
        "core": git(checkout, "rev-parse", "HEAD").strip(),
        "frontend": frontend,
        "sugar": git(pack_source, "rev-parse", "HEAD").strip(),
        "suite_commit": git(SUGAR, "rev-parse", "HEAD").strip(),
    }
    identity["sugar_status"] = git(pack_source, "status", "--short", "--", ".")
    identity["core_status"] = git(checkout, "status", "--short", "--untracked-files=no")
    if args.frontend_root:
        identity["frontend_override_index_sha256"] = hashlib.sha256(
            (args.frontend_root / "index.html").read_bytes()
        ).hexdigest()
    control = json.loads(
        (SUGAR / "tests/comfy_contract/support/control.json").read_text(
            encoding="utf-8"
        )
    )
    edits_reference = any(
        argument == "-u" or argument.startswith("--update-snapshots")
        for argument in args.playwright_args
    )
    from tools.compatibility.references import (
        is_reviewed_host,
        keep_reviewed_changes,
        merged_references,
        reviewed_frontend,
        reviewed_hosts,
    )

    reviewed = reviewed_hosts(SUGAR)
    is_control = all(identity[k] == v for k, v in control.items())
    if edits_reference and (
        args.frontend_root
        or identity["core_status"]
        or not (is_control or is_reviewed_host(identity, reviewed))
    ):
        parser.error(
            "Reference updates require the unmodified reviewed control checkout and its pinned frontend,"
            " or an unmodified host listed in reviewed-hosts.json"
        )
    reference_frontend = (
        None
        if is_control or args.frontend_root
        else reviewed_frontend(frontend, control["frontend"], reviewed)
    )
    identity["reference_frontend"] = reference_frontend or control["frontend"]
    packages = subprocess.check_output(
        [
            str(python),
            "-c",
            "from importlib.metadata import distributions;print('\\n'.join(sorted(str(d.metadata['Name'])+'=='+d.version for d in distributions())))",
        ],
        text=True,
    )
    (output / "packages.txt").write_text(packages, encoding="utf-8")
    (output / "versions.json").write_text(
        json.dumps(identity, indent=2), encoding="utf-8"
    )
    from tools.compatibility.upstream import record_dependencies

    try:
        record_dependencies(checkout, python, output, args.frontend_root)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        (output / "upstream.json").write_text(
            json.dumps({"frontend": {}, "core": {}, "error": str(error)}),
            encoding="utf-8",
        )
    with tempfile.TemporaryDirectory(dir=output.parent, prefix="comfy-") as temporary:
        with running_host(
            checkout,
            python,
            Path(temporary),
            output,
            args.frontend_root,
            pack_source=pack_source,
            enable_manager=args.with_manager,
        ) as address:
            if args.start_gate:
                # A server that starts while another host's scenarios run slows those scenarios
                # past their waits, so hosts started together begin only once all are up.
                args.start_gate.mkdir(parents=True, exist_ok=True)
                (args.start_gate / f"{output.name}.ready").write_text(
                    address, encoding="utf-8"
                )
                while not (args.start_gate / "go").exists():
                    time.sleep(1)
            test_args = list(args.playwright_args)
            if test_args[:1] == ["--"]:
                test_args.pop(0)
            suite = (
                SUGAR
                if edits_reference
                else installed_suite(Path(temporary), pack_source)
            )
            if suite != SUGAR:
                share_node_dependencies(suite)
            references = (
                merged_references(
                    suite, reference_frontend, Path(temporary) / "references"
                )
                if reference_frontend
                else None
            )
            result = subprocess.run(
                [
                    "node",
                    "node_modules/@playwright/test/cli.js",
                    "test",
                    "--config",
                    "scripts/compatibility/playwright.config.ts",
                    "--global-timeout",
                    str(args.test_timeout * 1000),
                    *test_args,
                ],
                cwd=suite,
                env={
                    **os.environ,
                    "SUGAR_COMFY_URL": address,
                    "SUGAR_COMPAT_MEASURE": "1",
                    "SUGAR_COMPAT_OUTPUT": str(output),
                    **(
                        {"SUGAR_COMPAT_SELECTED_CONTRACTS": json.dumps(selected)}
                        if selected
                        else {}
                    ),
                    **(
                        {"SUGAR_COMPAT_REFERENCES": str(references)}
                        if references
                        else {}
                    ),
                    "TEMP": temporary,
                    "TMP": temporary,
                    "TMPDIR": temporary,
                },
                # Let Playwright close its workers and flush outcomes after its own deadline.
                timeout=args.test_timeout + 60,
                check=False,
            )
            if edits_reference and references:
                # A reviewed host keeps only what it draws differently from the control.
                keep_reviewed_changes(references, SUGAR, frontend)
            from tools.compatibility.coverage import record_coverage

            from tools.compatibility.renderer_discovery import record_renderer_sources

            from tools.compatibility.screenshot_evidence import (
                record_screenshot_differences,
            )

            record_screenshot_differences(output)
            record_coverage(output)
            record_renderer_sources(output, python, args.frontend_root)
            return result.returncode


if __name__ == "__main__":
    sys.exit(main())
