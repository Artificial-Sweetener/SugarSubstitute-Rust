# ComfyUI compatibility

The upstream workflow compares the same SugarCubes source with its development control, the three newest stable ComfyUI releases and their shipped frontend wheels, the latest standalone frontend on the latest release, and upstream HEAD when it differs. The [control](tests/comfy_contract/support/control.json) records the exact development commit and frontend.

## Reproduce an incident

From `Sugar`, use a Git checkout at the reported ComfyUI revision, Python 3.12 and Node. The GIMP readiness scenario also runs the native companion probe with Rust 1.93.1. These Windows commands use a separate CPU environment and keep evidence on the data drive.

```powershell
$comfy = 'E:\devprojects\ComfyUI'
$data = 'D:\SugarSubstitute\comfy-compatibility'
$tempFolder = New-Item -ItemType Directory -Force "$data\tmp"
$env:TEMP = $tempFolder.FullName
$env:TMP = $env:TEMP
$python = "$data\host-env\Scripts\python.exe"
python -m venv "$data\host-env"
& $python -m pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cpu
& $python -m pip install -r "$comfy\requirements.txt" -r requirements.txt
npm ci
npx playwright install chromium firefox
python -m tools.compatibility.host --comfy $comfy --python $python --output "$data\replay-01"
```

For an independently updated frontend, install the exact wheel in that environment before replay, for example `& $python -m pip install comfyui-frontend-package==1.59.15`. Append `-- --project chromium --grep "44px toolbar"` to run one scenario. The runner stages the pack and core sources in a private profile, seeds a small Cube catalog, and starts a loopback Comfy server. Each run requires a fresh output directory. It retains package versions, the host log, upstream source locations, assertion results and browser failure artifacts.

For a failed scenario that captured host state, open `scenario-host-states.json` in the comparison artifact. Find the scenario title and browser. The record contains every measurement from the pinned control and the affected host, in capture order. The incident shows changed field paths when both runs reached the same number of measurement points. If a run stopped before a measurement, its capture count shows where the evidence ends.

GitHub runs Chromium and Firefox on separate Windows runners and isolated Comfy profiles for each discovered host. Each browser has a one-hour scenario budget. The incident compares results with the same browser on the pinned control. The raw artifacts use browser and host names such as `firefox-control` and `chromium-v0.46.0`. The shared inventory and interface evidence are in `chromium-control`. An interruption retains the finished assertions and the identities of unfinished checks. Each browser's comparison remains available when the other runner fails.

## Compare two SugarCubes builds on one host

Run the same historical suite with each pack installed on the same clean Comfy checkout and frontend. From the repository root, compare their two evidence directories.

```powershell
python .github/compatibility/compare_packs.py --original $originalRun --candidate $refactorRun --output $receipt
```

The comparison checks the Comfy revision, frontend, Python package set, Playwright version and suite digest. It pairs observations by browser and scenario. The receipt preserves changed captured values even when assertions pass, changed actual screenshot or JSON hashes, browser errors, and the evidence from failures. An unchanged failure records an existing incompatibility. A difference or an unfinished run returns status 1 for review. Mismatched environments return status 2. A receipt describes the scenarios exercised in those two runs.

## Locate a dependency and its intended outcome

[The source index](tests/comfy_contract/support/host-dependencies.json) lists host-facing expressions by production file. Generate the line-level ledger with `python -m tools.compatibility.inventory --output "$data\touch-points.json"`. Entries include source locations, surrounding intent where available, API classification, local test imports and directly assigned live contracts. An empty contracts list identifies a gap in direct live coverage. A local test import helps locate characterization tests. Run an area's existing tests with `npm run test:run -- <area>`. The inventory test detects changes in the source index. Review the changed dependencies before running `python -m tools.compatibility.inventory --write-index`.

[The contracts](tests/comfy_contract/support/host-contracts.toml) describe expected outcomes, source ownership and repair guidance. [The scenarios](tests/comfy_contract/integration/) exercise installed releases. [The reference artifacts](tests/comfy_contract/support/reference-images/) preserve the control. The fixtures and assertions give the authored values, geometry and state transitions. Inspect `checks.json`, the expected/actual/diff images and the retained browser trace. Open a trace with `npx playwright show-trace <trace.zip>`. [ComfyUI extension hooks](https://docs.comfy.org/custom-nodes/js/javascript_hooks) document the lifecycle entry points.

The [scope ledger](tests/comfy_contract/support/source-scope.json) also tracks runtime sources where the scanner found no host expression. Adding or removing an authored runtime file requires a scope review. Each complete host run records measured Python source lines and Chromium function calls under `source-coverage`. Its `coverage-index.json` distinguishes direct outcome assertions from files entered during a scenario and files with no observed execution. Firefox runs the user-visible assertions independently.

The compiler records each resolvable DOM query using its decoded selector or its exact element ID. The installed browser uses the corresponding lookup operation. At the end of a passing scenario, the comparison lists lost native element types, ARIA roles and changed CSS tokens shared by both control browsers. At each screenshot it also records the visible surface before the dialog, menu or renderer is dismissed. These named states compare within the same browser and report both additions and removals. `presentation-changes.json` names the scenario, state, browser, consumers, expected values and actual values. The lane's `appearance/` directory associates each named measurement with its reference image.

For each of the four visual styles, each browser compares the computed CSS roles on the mounted native node with its checked-in `<style>-native-theme.json`. The renderer transition checks the values again on the replacement node. The suite attaches the measured values as `computed-theme-roles`. A changed snapshot yields `theme-role-changes.json` with the checked-in reference, actual value and provider source lines for every affected role, including changes shared by the control and candidate. The inventory records each typed theme provider's declarations and the source lines using SugarCubes, Comfy and vendor properties. The named screenshot states also collect properties generated on the mounted surface at runtime.

Beside the line-level inventory, `local-characterizations.json` maps imported production modules to the repository tests that describe them. It records each test's declaration and line. Use those examples to recover intended behavior when investigating an upstream change in an adapter.

The comparison records changes to consumed Python implementations and frontend sources in `upstream-review.json`. A changed upstream dependency with a SugarCubes consumer lacking a direct live assertion triggers a review alert. The source hashes, callable locations, selector names and scenario evidence help maintainers decide whether the change affects a user. A matching hash or a passing fixture covers only the code or behavior it checks.

To compare local results, place one complete host run in `control/` and each candidate in a sibling directory. Run `python .github/compatibility/report.py --evidence <parent-directory>` from the repository root. Read `compatibility-report.md` in that directory. An incident yields a nonzero exit code.

## Ownership of Comfy interactions

Each extension entry point calls Comfy's documented registration API directly. The inventory records its identity and callbacks so the installed test can verify the contributions reached Comfy. A callback that uses an internal Vue component, relies on host read order, or chooses between historical store shapes delegates that operation to its SugarCubes owner. Its fixtures preserve those additional requirements. [Registration examples](frontend/comfyui/ui.ts) · [Documented hooks](https://docs.comfy.org/custom-nodes/js/javascript_hooks)

Python nodes declare their V1 schema directly. When SugarCubes inspects a foreign registered node, its schema owner preserves the bound method, the consumer's missing-value default, and the mask loader's second method read. Export and spatial analysis retain their separate eligibility and error rules. The installed check records the width schema and image sockets both readers obtain from ImageScale and ImageCrop. [Node schema owner](sugarcubes/comfy/node_schema.py) · [Custom node properties](https://docs.comfy.org/custom-nodes/backend/server_overview)

An extension can import the documented `app` and `api` bindings directly. The compiler records each actual binding, including aliases and multiline declarations. A namespace import, mixed import containing a private export, side-effect import or dynamic lookup is reviewed separately. The inventory also recognizes a direct return or local assignment of a documented data field on a verified Comfy receiver, such as `const value = widget.value`. Replacing that value, assuming a nested structure or using it in a historical fallback still requires evidence for the operation. Each occurrence is checked independently. [Application import](https://docs.comfy.org/custom-nodes/js/javascript_overview) · [API import](https://docs.comfy.org/custom-nodes/js/javascript_examples) · [Frontend objects](https://docs.comfy.org/custom-nodes/js/javascript_objects_and_hijacking)

The inventory sends every authored script in the reviewed scope to the TypeScript compiler, including files outside the frontend project. An omitted source fails the inventory with its path. The ownership check follows native interface inheritance through local subtypes and property redeclarations.

[The ownership policy](tests/comfy_contract/support/host-ownership.toml) assigns each reviewed interaction to the production module that implements it. Consumers call that module. Each entry identifies the observable dependencies that would reveal another implementation. The inventory checks ownership before writing either snapshot. A violation reports the consumer's file and line and the owner to call. Removing the last implementation from the owner also fails the check.

Use `python -m tools.compatibility.inventory` from Sugar to run the same check as CI. Private native members, direct Python host imports and native wire routes require a declared owner for new access. The policy records existing exceptions by dependency and source path. Pull requests compare that list with the base commit and can only shrink it. When moving a boundary, update its owner, migrate the callers and retain the historical fixtures together. Pull requests also compare new typed host members, private adapter accesses, native queue, prompt, history, upload and userdata routes, native component and bundle lookups, and reserved Comfy selectors, theme variables, module paths and settings against the base ledger. The same policy covers native Python protocols, dynamic host imports and native transport operations. A new raw access matching the policy needs an owner and an executable behavior fixture, including another use of the same dependency in a file. CI compares the number of outstanding accesses per file and dependency with the pull request base. Moving an existing expression to a new line in the same file preserves its count. The failure lists the locations, previous count and current count. The generated line-level ledger identifies registered dependencies through the `exclusive_owner` field. For a row without an exclusive owner, read its API status and source expression.

The control artifact's `ownership-review.json` reconciles every scanned source. It lists files with zero detected contacts and the expressions awaiting an ownership decision with their production paths and line numbers. Expressions shared by the most files appear first. Separate counts account for product styling, external editor APIs and proven public Comfy calls. The same report counts verified public import sites, direct calls on the imported API, plain reads of documented fields and erased type imports. SugarCubes can call the documented request and event registration methods directly. A Comfy-owned route or event name used by that call remains independently reviewable. [Custom routes](https://docs.comfy.org/development/comfyui-server/comms_routes) · [Server events](https://docs.comfy.org/development/comfyui-server/comms_messages) Its remaining review count identifies observations that still need a decision about ownership. When a new typed field access belongs to an existing operation, the PR check follows the compiler evidence for each occurrence. For example, a current widget value can participate in the historical storage fallback. The check inspects a second use of that field in the same new consumer independently. `host-interfaces.json` records the owner and executable behavior for interactions that have completed that review.

## Alerts and recovery

If a browser suite reaches its time limit, Playwright writes the checks it finished before the host shuts down. The incident marks the lane incomplete. Its `partial-outcomes.json` records the passed and failed checks, measured states and assertions, and identifies the cases left unobserved. A later scheduled run retries the incomplete comparison.

Each installed browser scenario that loads SugarCubes records console errors, unhandled exceptions and failed HTTP responses for extension assets. A new attributable error can trigger an alert even when the scenario otherwise passes. `browser-errors.json` lists the scene, browser, intended outcome, emitting asset, matching authored source and captured exception frame. Errors from an incomplete launch retain their evidence and comparison status.

[The workflow](../.github/workflows/sugar-upstream-compatibility.yml) polls at minutes 13 and 43 each hour on the default branch. GitHub scheduling and runner availability affect delivery time. A changed upstream matrix or SugarCubes revision starts a fresh comparison. A trusted default-branch run opens one incident issue and updates it when the failure set changes. A fully green comparison closes the issue. Pull requests produce a comparison artifact. An unavailable control, missing checks or unavailable source evidence leave qualification incomplete. The scheduled monitor retries unchanged incomplete results in the next six-hour UTC window. A new upstream or SugarCubes revision is eligible at the next half-hour poll. Manual dispatch always retries immediately. Source changes identify dependencies requiring review. Browser results identify observed divergences.

The repository needs Actions and Issues enabled. Scheduled runs start when the workflow reaches the default branch. Maintainers receive notifications according to their GitHub issue subscriptions and notification settings.

## Prove the failure path

With the recorded control and frontend installed, run the drill from the repository root.

```powershell
python .github/compatibility/drill.py --comfy $comfy --python $python --output "$data\toolbar-drill-01"
python .github/compatibility/drill.py --fault module-export --comfy $comfy --python $python --output "$data\module-drill-01"
python .github/compatibility/drill.py --fault theme-role --comfy $comfy --python $python --output "$data\theme-drill-01"
python -m unittest discover -s .github/compatibility -p 'test_*.py'
```

The drill serves the original frontend and a disposable copy with a 52-pixel toolbar constraint. It requires the original 44-pixel check to pass, the altered check to fail, and the normal incident report to contain both measurements. The module-export drill removes the legacy element factory export from a disposable copy of the installed frontend and requires the incident to name the missing binding and its SugarCubes owner. The theme-role drill changes the Fluent node’s motion duration in the installed frontend and requires the report to locate its authored provider and show 150ms changing to 471ms at initial mount and remount. For each divergent role, the incident includes the expected reference and measured value. The attached CSS evidence lists matching declarations on the element and its ancestors, their selectors, stylesheet and rule addresses, priorities, active conditions and any unreadable stylesheets. The issue lifecycle test verifies creation, deduplication, change notification and closure. Reference updates require the recorded control and review of the intended behavior change.


On a pull request the discovery job reads the changed files, their proof groups and subscriptions in `TEST_POLICY.toml`, and the production import graph, including transitive consumers. A reviewed activation edge identifies where the installed-host test enters a feature. Changing either end of that edge or removing the import selects the full matrix. A change confined to a known area with a reviewed installed-host outcome runs the pinned control and the latest stable release. Both lanes run the full browser suite. Shared dependencies, deleted or unclassified files, and changes to qualification infrastructure run the full release matrix. The discovery summary records the reason, implicated local proof groups, and installed-host contracts. Scheduled upstream checks and manual qualification run the full matrix.

Each reviewed interaction records its expected behavior and the exact named test cases for its host forms. The inventory verifies that those cases still exist. The line-level report includes these references in `historical_fixtures` and the expected result in `reviewed_behavior`. A rule can name a host module required by its implementation. Other owners using that module still require their own reviewed operations.

The control artifact includes `host-interfaces.json`. Each entry lists its implementation, direct and transitive module importers, affected areas, local proof groups, fixture cases, and associated real-host outcomes. For each associated live contract, `live_contract_sources` names the scenario’s declared SugarCubes sources reachable from this interface. The `historical_fixture_inputs` field records which production files select that owner's fixtures. It includes the owner, the modules that call it through imports or re-exports, and the modules its implementation depends on. The local gate runs the proof groups containing those cases, including cases in another area. A pull request outside the reviewed source list, or one touching a module whose callers have no path to a reviewed installed-host contract, receives the full release matrix.

Comfy runs the prestartup script before it imports the node pack. SugarCubes loads its private pack installer and versioned model-root API from files during that phase. The ownership registry records those file loads alongside ordinary module dependencies. A cold-start fixture installs the pack in a temporary Comfy profile, captures each caller and target in a fresh interpreter, and checks the selection graph against that trace. A separate fixture retains an already loaded v1 API while the on-disk pack changes. [Installed-pack tests](tests/pack_install/integration/test_prestartup_update_step.py)

For a backend member incident, compare `backend-contract.json` with the actual snapshot. The `members` table records the consumed operations each live Python object exposes. The incident lists added, removed and changed members with their receiver and matching source lines. Browser probes read the member on the live object. The backend observer classifies stored attributes without invoking descriptors. For example, a settings reader that becomes an object is reported as `callable → object`. Each reviewed interaction in `native-member-changes.json` includes its owner, intended behavior and historical fixture cases. When both hosts diverge from the reviewed fixture, the structured comparison uses the two actual snapshots. [Backend probe](tests/comfy_contract/integration/backend-shapes.live.ts)

The CI runner compiles the GIMP connection probe and exercises its historical Rust response fixtures before starting the browser suite. To prepare a cold local build from Sugar, run `node --import tsx scripts/compatibility/gimp-readiness.ts`. The native socket probe enforces its own network deadline.

The installed browser reads each runtime export imported from a Comfy frontend script. The check can run even when SugarCubes setup fails. Its reference records the module URL, upstream export name and value type. The source report fingerprints the JavaScript file the installed frontend actually serves at that URL and lists the lines containing the binding. Dialogs obtain the legacy element factory from one module. A separate browser scenario checks the appearance, keyboard cancellation and affirmative result of the confirmation dialog. [Dialog element factory](frontend/comfyui/ui/dialogs/ComfyDialogElement.ts) · [Installed frontend checks](tests/comfy_contract/integration/native-host.live.ts)


The server-start check records the return from Comfy’s actual listening coroutine and the subsequent SugarCubes acknowledgement. Its evidence includes the upstream parameter names, the installed observer, and whether Comfy registered the expected node classes. A changed signature can make SugarCubes fall back to page-load confirmation. Compare the installed-host evidence with the historical tests for failed startup, changed parameters and missing hooks. [Startup adapter](sugarcubes/backend/self_update/comfy_start.py) · [Historical update tests](tests/backend_api/integration/test_self_update_routes.py)

Comfy documents `PromptServer.send_sync` for server messages. SugarCubes’ updater also depends on delivery from a worker thread, the event payload and releasing browser subscriptions. The installed-host scenario publishes an isolated sample through the real sender and compares what the active and released listeners receive. [Comfy server messages](https://docs.comfy.org/development/comfyui-server/comms_messages) · [Installed backend checks](tests/comfy_contract/integration/backend-shapes.live.ts)


The Python call check binds SugarCubes’ declared positional argument counts and keyword-only names against the methods on the installed queue, execution module, user-file manager, route decorators, folder registry, image decoder and mesh writer. It retains the native signature and source declaration for every measured call. A newly added optional upstream argument is compatible with an existing call that omits it. Value-dependent protocols for decoded tensors and encoded model files have executable fixtures in the receiver table. [Call forms](tests/comfy_contract/support/backend-call-forms.json) · [Receiver table](tests/comfy_contract/support/backend-protocol-receivers.json) · [Installed provider check](tests/comfy_contract/integration/backend-shapes.live.ts)

The inventory records Photoshop application fields against the imported editor binding, including immutable aliases. A shadowed or reassigned `app` stays in the Comfy review inventory when its origin is uncertain.

Each indexed Python provider has a separate check for each declared argument form. A failure names the receiver and method, the positional and keyword arguments SugarCubes used, the local protocol declaration and the signature Comfy installed. Python methods defined in the core checkout include a relative file and line. To replay a deliberate native keyword rename, run the following from the repository root with the pinned Comfy checkout and its interpreter.

```powershell
python .github/compatibility/drill.py --fault python-keyword --comfy $comfy --python $python --output $output
```
