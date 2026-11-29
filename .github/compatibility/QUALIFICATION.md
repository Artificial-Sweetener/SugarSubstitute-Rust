# Initial upstream findings

On November 28, 2026 the Windows CPU qualification exercised SugarCubes from development commit `bca06cfd6228c2135477c655ee35f1528cbb4580`. Each release ran with its own pinned frontend. The table records observations from scenarios shared across the runs.

| ComfyUI | Frontend | Substitute toolbar, Chromium and Firefox | Native projected node loader, Chromium | Spectrum reference card, Chromium |
| --- | --- | --- | --- | --- |
| Development control `a1c421994cdc` | 1.47.11 | 44 px | Loaded the matching Vue renderer | 270 × 299 px |
| v0.44.0 `2c75dc1b379a` | 1.57.6 | Toolbar row missing | Module discovery exceeded its fetch limit | 270 × 297 px |
| v0.45.0 `989d93d0d968` | 1.58.5 | Toolbar row missing | Module discovery exceeded its fetch limit | 270 × 297 px |
| v0.46.0 `a277b5bf213e` | 1.59.6 | Toolbar row missing | Module discovery exceeded its fetch limit | 270 × 297 px |

The two-Cube authoring scenario preserved independent aliases and widths after serialization and replay on all three releases in both browsers. The project storage scenario preserved Unicode text, mask bytes and destination contents after a conflicting move on all three releases.

On the pinned control, Firefox opened the Substitute Settings dialog through the application menu and completed search and close. Its search field was inactive after opening, although the Settings workspace calls `focusSearch()` after mounting. The focus assertion stays enabled and appears as an existing control failure in comparisons. [Settings workspace](../../Sugar/frontend/comfyui/ui/settings/SettingsWorkspaceHost.ts) · [Settings scenario](../../Sugar/tests/comfy_contract/integration/workspace.live.ts)

## Full development matrix

One frozen set of 82 checks ran against each of the six installed core/frontend pairs. Each browser ran 41 checks. Every lane had the same SugarCubes product and suite digests. Failed checks below include setup failures and existing control defects. Several checks can expose the same underlying defect.

| Host | Frontend | Passed | Failed | Browser or host setup failures included |
| --- | --- | ---: | ---: | ---: |
| Development control | 1.47.11 | 79 | 3 | 2 |
| v0.44.0 | 1.57.6 | 47 | 35 | 0 |
| v0.45.0 | 1.58.5 | 47 | 35 | 0 |
| v0.46.0 | 1.59.6 | 46 | 36 | 1 |
| v0.46.0 with the standalone frontend | 1.59.15 | 46 | 36 | 2 |
| Upstream HEAD at `5f0d863aa0c5` | 1.59.15 | 45 | 37 | 3 |

Both interrupted Firefox control scenarios passed on an independent replay with the same source digests. The full control exercised 434 of the 624 indexed source files. The ledger contains 4,952 host-facing occurrences. The 35 contract families name 78 implementation owners, of which 56 appear in the host-dependency index. Static source comparisons, native member snapshots, selector measurements and local characterization tests provide additional evidence. The runtime index identifies the 190 indexed files without measured execution in this control.

GitHub Actions separately qualified the published SugarCubes 0.38.0 baseline using Windows Server 2022 runners. The control passed 81 of 82 checks. Its sole failure was the same Firefox Settings focus discrepancy. The hosted fault drill passed and captured the injected 52-pixel toolbar against the unchanged 44-pixel control. [Hosted qualification](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/actions/runs/46130231066)

## Repair evidence

- **Toolbar.** Comfy moved the workflow actions landmark from a button to a group. SugarCubes searches for `button[aria-label="Workflow actions"]`. Compare `TopMenuSection.vue` with the shared SugarCubes landmark owner. Exercise both toolbar layout and override docking on the old and new host, including the shared row's 44-pixel height. [Landmark owner](../../Sugar/frontend/comfyui/ui/core/ComfyToolbarLandmarks.ts) · [Toolbar layout](../../Sugar/frontend/comfyui/ui/surface/frame/SubstituteToolbarLayout.ts) · [Override docking](../../Sugar/frontend/comfyui/ui/relations/infrastructure/NativeOverrideToolbarHost.ts)
- **Graph links.** The representative graph exposed its private `_links` collection on the control. The member was absent on all three releases, the separately installed frontend and upstream HEAD in Chromium. The connected red/cyan output fixture still executed with the correct image for each Cube. Inspect lookup precedence in the graph query owner and replay the native subgraph boundary and endpoint fixtures. [Graph queries](../../Sugar/frontend/comfyui/ui/graph/GraphQuery.ts) · [Boundary resolver](../../Sugar/frontend/comfyui/ui/cube/graph/NativeSubgraphBoundaryResolver.ts) · [Member comparison](../../Sugar/tests/comfy_contract/integration/host-members.live.ts)
- **Projected nodes.** The installed frontend must supply the native node component, its matching Vue runtime, node-data extraction and socket layout synchronization. The current traversal reaches its 128-module guard on all three Chromium runs. Compare the candidate's actual module graph and capability signatures with the control before changing discovery. Re-run the native component probe, projected field edits and renderer switching. [Module traversal](../../Sugar/frontend/comfyui/ui/surface/ComfyFrontendModuleGraph.ts) · [Capability discovery](../../Sugar/frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.ts) · [Live probe](../../Sugar/tests/comfy_contract/integration/native-host.live.ts)
- **Visual divergence.** On v0.46.0 the Chromium Spectrum card differed at 2,369 pixels. The PhotoPro card changed from 270 × 259 to 270 × 267 pixels, with 56,753 differing pixels. Compare the CSS bindings and native widget markup against the checked-in reference image, then replay the renderer transition with the same workflow. [Reference images](../../Sugar/tests/comfy_contract/support/reference-images) · [Renderer scenarios](../../Sugar/tests/comfy_contract/integration/renderers.live.ts)

On v0.46.0 with standalone frontend 1.59.15 and on upstream core `5f0d863aa0c5` with frontend 1.59.15, the Chromium toolbar and native renderer probes also failed. The browser queue reported the completed fixture under its authored workflow name on both hosts.

The failure drill imposed a 52-pixel minimum on the upstream toolbar in a disposable frontend. The unchanged control passed. The altered frontend failed, and the incident report contained the expected 44 pixels, the observed 52 pixels, the owning code and the replay scenario. [Fault drill](drill.py)

## Repair replay on the latest stable release

In a disposable copy of the published SugarCubes source, both toolbar consumers recognized either the original button or the new group carrying the same workflow-actions label. Rebuilding the web artifacts restored the 44-pixel row on v0.46.0 with frontend 1.59.6. The existing check passed on the development control and the repaired latest release in Chromium and Firefox. The repository PR contains the compatibility monitor. The experimental product fix was tested in a separate worktree.

The same local v0.46.0 replay logged a background model catalog failure while both browser checks passed. The reporter located the call from `sugarcubes/model_library/infrastructure/comfy_roots.py:175` into upstream `folder_paths.py:459`. Windows raised `ValueError` when resolving the seeded checkpoint across mounts. The compared local control and the hosted v0.46.0 full run did not log this exception. The report retains the failing stack and log line so a maintainer can reproduce the path-dependent case separately.


## Native field labels and renderer transitions

On v0.45.0 with frontend 1.58.5, Chromium and Firefox both displayed the GIMP EmptyImage field as `color` beside a red `#ff0000` button. The development control displayed `Color` on the GIMP numeric control. Both builds displayed `Batch Size`. The label divergence appeared on initial mount and after returning from the legacy canvas. All eight style/browser combinations passed the visible-field and screenshot checks on the development control.

Reproduce with the renderer scenario in [renderers.live.ts](../../Sugar/tests/comfy_contract/integration/renderers.live.ts) and the filter `--grep "gimp native node"`. Compare the [control reference images](../../Sugar/tests/comfy_contract/support/reference-images/) with the actual card and its accessibility tree. Trace native widget discovery in [ComfyNativeNumericField.ts](../../Sugar/frontend/comfyui/ui/surface/appearance/ComfyNativeNumericField.ts), the GIMP control choice in [GimpThemeRuntime.ts](../../Sugar/frontend/comfyui/ui/surface/appearance/GimpThemeRuntime.ts) and the [display-label formatter](../../Sugar/frontend/comfyui/ui/surface/appearance/DisplayLabels.ts). The assertion for the serialized color remains `16711680`.

## Locating a change in the host

The `upstream.json` from each run records the host source files that reference a frontend symbol and the SugarCubes files that consume it. On the development control, `$pinia` led to `node_modules/pinia/dist/pinia.mjs`. On v0.44.0, v0.45.0 and v0.46.0 it led to `node_modules/pinia/dist/pinia.js`. All four shipped source maps located `_vnode` in Vue runtime-core and `data-v-app` in Vue runtime-dom.

For core bindings, compare the definition, line and signature hash under `coreDefinitions`. For example, `server.PromptServer.instance` moved from `server.py:217` on the control to `server.py:262` on all three releases. The assignment retained its signature in all four checkouts. Its SugarCubes owner is [installed_runtime.py](../../Sugar/sugarcubes/comfy/installed_runtime.py).

The node-card header and title come from the native Vue component `src/renderer/extensions/vueNodes/components/NodeHeader.vue`. In the development control the header ID prefix and title occur on lines 14 and 44. The corresponding lines are 14 and 45 in v0.44.0, and 8 and 37 in v0.45.0 and v0.46.0. The frontend source map index records these lines under `definitions[path].lines`. [SugarCubes card landmarks](../../Sugar/frontend/comfyui/ui/core/ComfyNodeCardLandmarks.ts)

During the header ownership refactor, Chromium produced byte-identical CSS for all 16 compared outputs, including light and dark appearance rules, Cube surface styles and relations. Both builds were served at the same origin so generated icon URLs could be compared directly. The same 51 checks passed before and after the change across header replacement, tooltip restoration, rename handling, editor chrome, disclosure and Cube mounting. [Projected card scenarios](../../Sugar/tests/surface/integration/comfy_vue_node_card_renderer.test.ts) · [Cube mount scenarios](../../Sugar/tests/surface/integration/comfy_vue_cube_node_host.test.ts)

The two-browser replay of native card styles and renderer transitions passed all 10 checks on the pinned control. On each of v0.44.0, v0.45.0 and v0.46.0, the same 10 checks failed on the original build and the refactor. The observed dimensions matched between builds. Three screenshot comparisons reported different numbers of changed pixels between the two runs. The retained images distinguish those differences from a change in card dimensions.

## Native link endpoints and folder registries

The original pack at `c09cbf339` loaded a saved EmptyImage → ImageInvert workflow in Chromium and Firefox on the pinned control. The native link exposed `id`, `origin_id`, `origin_slot`, `target_id`, `target_slot` and `type` in both browsers. All previously captured native members retained their values in the membership snapshot. Following the endpoint refactor, both browser checks passed on the control. Each of the three releases retained the six link fields and passed the dirty-snapshot and movement scenario in both browsers. The native-member check identified exactly one difference on each release, the previously observed removal of `graph._links`. [Workflow scenario](../../Sugar/tests/comfy_contract/integration/authoring.live.ts) · [Endpoint owner](../../Sugar/frontend/comfyui/ui/graph/ComfyLinkEndpoints.ts)

The original pack's backend probe confirmed `folder_paths.get_user_directory` on the control in Chromium and Firefox. Adding that getter to the backend reference preserved every recorded route, node schema and other member. A missing directory operation appears under its full name in the incident artifact alongside its SugarCubes source locations. [Backend scenario](../../Sugar/tests/comfy_contract/integration/backend-shapes.live.ts) · [Directory owner](../../Sugar/sugarcubes/comfy/media_directories.py)

On all four core checkouts, the source index located the two initialization branches of `folder_paths.base_path` at lines 16 and 18 and those of `models_dir` at lines 21 and 23. The stored hashes cover the conditions that select a branch and the category assignments that populate the folder registry. [Native definition checks](../../Sugar/tests/comfy_contract/contract/test_native_source_definitions.py)

The Substitute installer's offline configuration worker ran against the original and refactored v1 APIs in separate profiles. Both wrote byte-identical `.substitute/model_root.json` records for the same selected directory, preserved the bytes on repeat, and returned the same `unsupported_schema` error while preserving a future-version record. [Installer consumer](../../Substitute/installer/worker/model-root.mjs) · [Public API](../../Sugar/sugarcubes_model_roots/__init__.py)

The folder-registry refactor passed seven installed-host checks in each browser on each of the four hosts (56 of 56). These checks exercised native backend registrations, saved model-root redirection, image and mask upload, output discovery, queue execution and connected output ownership.

## Native UI settings registry

The frontend source maps locate the assignment to `ui.settings` in `src/scripts/ui.ts`. The control (line 385) and v0.44.0 (line 327) construct `ComfySettingsDialog(app)`. Releases v0.45.0 (line 351) and v0.46.0 (line 347) construct it without an argument. The browser probe separately checks the installed application's registry. [Registry owner](../../Sugar/frontend/comfyui/ui/core/ComfyUiSettings.ts) · [Browser probe](../../Sugar/tests/comfy_contract/integration/host-members.live.ts)

On the pinned host, Chromium and Firefox both observed the original SugarCubes build’s registry, its three methods (`addSetting`, `getSettingValue`, `setSettingValue`), and its in-memory `settingsValues` table. All previously recorded member lists matched the checked-in control. The executable historical cases also check the native receiver, omitted read defaults, legacy Fluent selection, and the Cube stack’s captured writer. [Visual style fixture](../../Sugar/tests/surface/integration/visual_style_preference.test.ts) · [Stack fixture](../../Sugar/tests/surface/unit/cube_stack_preferences.test.ts)

## Live widget lists

The original build at `c09cbf339` passed both widget lifecycle suites, including duplicate names in projected controls and a failed extraction on an inherited, reactive widget array. The same 13 checks passed after moving node widget access into its owner. The frontend source maps place `addCustomWidget` in `src/lib/litegraph/src/LGraphNode.ts` on lines 2057 and 2062 in the control, 2324 and 2329 in v0.44.0, 2339 and 2344 in v0.45.0, and 2419 and 2424 in v0.46.0. [Widget owner](../../Sugar/frontend/comfyui/ui/graph/ComfyNodeWidgets.ts) · [Projection fixtures](../../Sugar/tests/surface/unit/native_projected_widget_history.test.ts) · [Extraction fixtures](../../Sugar/tests/surface/unit/native_presentation_fields.test.ts)

## Native member shapes

Chromium and Firefox independently measured 156 frontend members and 33 backend members with the original SugarCubes build at `c09cbf339` on the pinned host. Both browsers returned the same kinds. Every previously recorded member, backend route and wire schema survived the comparison. Older presence-only artifacts can still establish additions and removals. The reporter compares kinds when both measurements supply them. [Browser probe](../../Sugar/tests/comfy_contract/integration/host-members.live.ts) · [Backend observer](../../Sugar/tests/comfy_contract/support/host_observer.py) · [Reporter fixtures](test_report.py)

A controlled Chromium run on the pinned host replaced the native settings reader with a plain object. The paired control passed and the fault run failed. Both ran the same pack and test suite. The generated alert identified exactly one change, `settings.getSettingValue` from callable to object, and linked the registry owner with its receiver, read-default, theme and saved-setting fixtures. [Alert classifier](report.py) · [Settings owner](../../Sugar/frontend/comfyui/ui/core/ComfyUiSettings.ts)
