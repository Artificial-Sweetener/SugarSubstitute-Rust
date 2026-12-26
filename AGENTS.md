# AGENTS.md

## Repository layout

This repository holds two independently released components.

- `Sugar/` is the SugarCubes ComfyUI node pack. Its `__init__.py` and `pyproject.toml` sit at
  the folder root, which is the exact shape ComfyUI loads and the Comfy Registry publishes. The
  pack installs as `custom_nodes/SugarCubes`. `Sugar/agents.md` and the nested `AGENTS.md`
  files under `Sugar/integrations/` govern everything in this folder.
- `Substitute/` is the SugarSubstitute Rust workspace: the desktop host and the native canvas.
  `Substitute/AGENTS.md` governs everything in this folder.

The repository root stays thin: CI workflows, `.gitmodules`, pre-commit configuration and these
instructions. Never add a `Cargo.toml`, `package.json` or `pyproject.toml` at the root; Cargo,
npm and Python tooling discover their projects by searching parent directories, and each
component (including the separate `Sugar/integrations/gimp/companion` Cargo workspace) relies on
finding none above it.

## Working in a component

- Run Substitute commands from `Substitute/` (`cargo xtask check`, `cargo xtask verify`).
- Run SugarCubes commands from `Sugar/` (`npm run check:changed`, `npm run check:staged`,
  `npm run check`).
- Substitute consumes the SugarCubes host contract directly from `Sugar/integrations/contracts`,
  declared in `Substitute/governance/monorepo/components.toml`. A change there changes both
  components: run both components' gates.
- Commits follow the component's own commit rules. Scope commits to one component unless the
  outcome is a single cross-component change.

## CI checks

Main is green when these three checks have passed for its tree.

- **SugarSubstitute verification** (`.github/workflows/substitute-verify.yml`) runs on a push that
  changes `Substitute/` or a folder the workspace consumes: the SugarCubes host contract, the
  pack-install vectors, the host conformance kit and the update repository's root.
  `Substitute/governance/monorepo/components.toml` lists them, and a SugarSubstitute release
  publishes only sources this verification passed on.
- **SugarCubes quality** (`.github/workflows/sugar-quality.yml`) runs on pull requests and on
  branches other than main; on main, dispatch it for the commit. A push to main runs only its
  host-access job, which checks Comfy host access against the commit the push replaced.
- **SugarCubes upstream compatibility** (`.github/workflows/sugar-upstream-compatibility.yml`) runs
  the scenarios and hosts a pushed change can affect, and [upstream discovery](.github/workflows/sugar-upstream-discovery.yml) checks for new releases every 15 minutes.

A check proves its inputs, not a commit: a result for identical inputs stands, and a push that
changes none of a check's inputs does not run it. The compatibility workflow records each host job it
proved under the job's inputs and repeats only the jobs whose inputs changed;
`Sugar/COMPATIBILITY.md` describes what a run repeats, the daily flakiness sample and the weekly
run that reuses nothing. A push-triggered compatibility run that finishes without host jobs
selected nothing for that change; it is not a proof of the scenarios.

## Releases

- Each component releases on its own: tags `sugarcubes-v<version>` and `substitute-v<version>`,
  its own `CHANGELOG.md`, and its own version files. Features and breaking changes bump the
  minor version; fixes and performance changes bump the patch version.
- A commit counts toward a component when it changes that component's folder, or when it is part
  of that component's imported standalone history. A change elsewhere releases nothing.
- A component's first release continues the baseline it declares in
  `.github/release/lib/components.mjs` (SugarCubes: 0.15.3); one with neither a release tag nor
  a declared baseline does not release.
- `.github/release/` owns the release tooling (semantic-release, commit scoping, GitHub
  publication and the SugarCubes registry archive); `.github/workflows/release.yml` runs it,
  only when dispatched. It publishes only when the dispatch asks to and the repository
  variable `RELEASES_ENABLED` is `true`; otherwise it is a dry run in a disposable clone with no
  credentials. The Comfy Registry upload of a SugarCubes release needs the repository variable
  `COMFY_REGISTRY_ENABLED` to be `true` as well. A SugarCubes release first runs
  `.github/workflows/sugar-upstream-compatibility.yml` on its commit and publishes only when every
  host passes, and it checks the archive it built against the pack's declared shipped form
  (`python -m tools.compatibility.shipped_form`) before its release commit. Test the tooling
  with `npm test` and `npm run format:check` from that folder, and
  `python -m unittest discover -s tests -p "test_*.py"` with SugarCubes and the pinned
  comfy-cli installed. Never publish from a local checkout. A release that stopped after its
  commit reached `main` is completed by dispatching the workflow again: the run tags and
  publishes that commit.
- A SugarSubstitute release publishes its update package to the signed update repository (the
  assets of the `substitute-updates` release) and its installer,
  `SugarSubstitute-Setup-<version>.exe`, to its own GitHub release. The package carries the
  SugarCubes archive released as the version the released commit declares. Before its tag, the
  release requires the released commit to keep every protocol schema and capability that archive
  was released with (`python .github/release/carried_contract.py <archive>
  Sugar/integrations/contracts`).
  `.github/workflows/substitute-installer.yml` builds the installer from the signed state the
  update repository publishes; dispatch it with the version to build that installer again.
