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

"""Supply the disposable Comfy host with a real local Git origin for source synchronization."""

from importlib import import_module
import json
from pathlib import Path
import subprocess


def _git(root: Path, *args: str) -> str:
    return subprocess.check_output(
        [
            "git",
            "-C",
            str(root),
            "-c",
            "user.name=Compatibility",
            "-c",
            "user.email=compatibility@invalid.example",
            *args,
        ],
        text=True,
    ).strip()


class LocalLibrarySource:
    """The external repository tree comes from Git. The app performs its own preflight and fetch."""

    repositories = frozenset(
        name + browser
        for name in ("SourceFixture", "StaleFixture")
        for browser in ("", "Firefox")
    )

    def __init__(self) -> None:
        self.sources: dict[str, tuple[Path, Path]] = {}
        self.bound = False

    def prepare(self, pack: Path, package: str, repo: str) -> dict[str, object]:
        if repo not in self.repositories:
            raise ValueError("Unknown compatibility source")
        if repo in self.sources:
            return self.state(repo)
        root = pack / ".sugarcubes"
        origin = pack.parent.parent / ("compatibility-origin-" + repo)
        origin.mkdir()
        _git(origin, "init", "--quiet", "-b", "main")
        content = json.loads(
            (root / "Artificial-Sweetener/Base-Cubes/Compatibility.cube").read_bytes()
        )
        content["cube_id"] = f"Compatibility/{repo}/SourceHeight.cube"
        content["metadata"]["default_alias"] = "SourceHeight"
        asset = origin / "SourceHeight.cube"
        for height in (16, 24):
            content["implementation"]["nodes"]["color"]["inputs"]["height"] = height
            asset.write_text(json.dumps(content), encoding="utf8")
            _git(origin, "add", "--", asset.name)
            _git(origin, "commit", "--quiet", "-m", f"Source image height {height}")
            if height == 16:
                checkout = root / "Compatibility" / repo
                checkout.parent.mkdir(exist_ok=True)
                _git(
                    checkout.parent,
                    "clone",
                    "--quiet",
                    "--",
                    origin.resolve().as_uri(),
                    repo,
                )
        self.sources[repo] = origin, checkout
        if not self.bound:
            preflight = import_module(
                ".backend.services.tracked_repo_preflight_service", package
            )
            previous_tree = preflight.TrackedRepoPreflightService._load_github_tree
            sources = self.sources

            def local_tree(
                service: object, *, owner: str, repo: str, branch: str
            ) -> object:
                if owner == "Compatibility" and repo in sources:
                    remote, _ = sources[repo]
                    paths = _git(
                        remote, "ls-tree", "-r", "--name-only", branch
                    ).splitlines()
                    return preflight.HttpJsonResponse(
                        200,
                        {},
                        {
                            "tree": [{"type": "blob", "path": path} for path in paths],
                            "truncated": False,
                        },
                    )
                return previous_tree(service, owner=owner, repo=repo, branch=branch)

            preflight.TrackedRepoPreflightService._load_github_tree = local_tree
            self.bound = True
        return self.state(repo)

    def state(self, repo: str) -> dict[str, object]:
        origin, checkout = self.sources[repo]

        def height(directory: Path) -> int:
            cube = json.loads((directory / "SourceHeight.cube").read_bytes())
            source_height: int = cube["implementation"]["nodes"]["color"]["inputs"][
                "height"
            ]
            return source_height

        return {
            "sourceHead": _git(origin, "rev-parse", "HEAD"),
            "checkoutHead": _git(checkout, "rev-parse", "HEAD"),
            "sourceHeight": height(origin),
            "checkoutHeight": height(checkout),
        }
