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

On v0.44.0, v0.45.0 and v0.46.0, the two browsers independently measured the same five differences from the control. The graph lost its `_links` map. The node's `pos` changed from a buffer view to an object and its `renderingSize` changed from a buffer view to an array. On the first EmptyImage widget, `advanced` and `hidden` changed from undefined to booleans. The installed-host layout and field-lifecycle checks exercise the consumers of those representations. [Native outcome checks](../../Sugar/tests/comfy_contract/integration/host-members.live.ts)

## Node class selection

The input loader, icon, surface inference and widget-rebinding fixtures exercised competing class names, missing values, whitespace and creation failure on the original product. The four suites passed all 65 checks after consolidation. In the installed frontend source maps, `src/lib/litegraph/src/LiteGraphGlobal.ts` registers native types at line 403 in the control, 442 in v0.44.0 and v0.45.0, and 496 in v0.46.0. [Class owner](../../Sugar/frontend/comfyui/ui/graph/ComfyNodeType.ts) · [Source lookup fixtures](../../Sugar/tests/comfy_contract/contract/test_native_source_definitions.py)

## Native layout and field behavior

On the control and all three recent releases, Chromium and Firefox placed an EmptyImage at the requested origin and measured positive bounds under the LiteGraph and Vue coordinate conventions, both expanded and collapsed. The advanced disclosure opened and closed with two refreshes. A native numeric field retained the intended value, visibility and enabled state through hide, show and final release. These checks passed all 16 checks on the original product and all 16 on the refactored build before the geometry-owner change. The geometry scenario now also measures a restored workflow before the first layout write. [Installed-host scenarios](../../Sugar/tests/comfy_contract/integration/host-members.live.ts)

Three historical fixtures also passed on the original build. Array positions retain their identity, typed positions take the native assignment path, and each renderer retains its title offset. A failed native size setter aborts before notification. Minimum-size enforcement reads the live size separately for each axis and notifies with a fresh tuple even when the setter mutates its argument. All 34 checks in the four geometry and renderer suites passed after consolidating those operations. [Position and size fixtures](../../Sugar/tests/surface/unit/comfy_node_geometry.test.ts) · [Minimum-size fixture](../../Sugar/tests/cube/integration/cube_node_minimum_size_adapter.test.ts)


## Native member changes and user outcomes

The original build at `c09cbf339` and the refactored build ran the same browser suite against the pinned host and ComfyUI 0.44.0, 0.45.0, and 0.46.0. On all three newer releases, Chromium and Firefox measured five changes. The graph link map was absent, the position vector was an object, the rendering-size vector was an array, and the advanced and hidden widget flags were booleans. Both builds produced the same outcome in each of the 24 comparisons. The installed node geometry and widget lifecycle checks passed in both browsers on all four hosts. The member comparison failed on each newer release in both builds. Each of the five changed members mapped to a single implementation owner. The alert shows the control and candidate result for each linked live fixture in the same browser. [Native member and behavior checks](../../Sugar/tests/comfy_contract/integration/host-members.live.ts) · [Alert comparisons](report.py)

## Active Comfy server resources

Five read-order fixtures passed on the original build and on the consolidated server interfaces. They exercise installers that need different combinations of the native application, route table, queue and active user file service. On the pinned host, Chromium and Firefox independently measured the same application, user manager and file lookup kinds on the original build. All existing backend member kinds, routes and node schemas matched the reviewed reference. The original and refactored builds passed all 16 paired backend and file check outcomes across the pinned host and ComfyUI 0.44.0, 0.45.0 and 0.46.0 in Chromium and Firefox. The check writes through Comfy's user-data API, reads the bytes from the folder SugarCubes returns to the desktop, and deletes the temporary file. [Server interfaces](../../Sugar/sugarcubes/comfy/server_http.py) · [Installed user-file check](../../Sugar/tests/comfy_contract/integration/host-storage.live.ts)

## Registered extensions

The source inventory follows the native registration signature to the object SugarCubes supplies. It records the entry point, the implementation location of each hook and the command and menu fields contributed by the command factory. The installed-host references identify ten callbacks for `SugarCubes.UI` and one for `SugarCubes.PageLoadReport` in each browser. The ownership check rejects two registration sites for the same extension identity, including inside one source file. [Registration inventory](../../Sugar/scripts/compatibility/extension-registration.ts) · [Installed registration check](../../Sugar/tests/comfy_contract/integration/presentation-contract.live.ts)


## Native CSS property ownership

SugarCubes uses 102 named Comfy, graph-renderer and PrimeVue CSS properties across 46 authored modules. The shared constant supplies the spelling. Each caller retains its selector, element, fallback chain and cascade priority. The source inventory records direct reads and declarations in CSS, HTML and browser scripts. It follows each typed property back to its source so the alert can identify the callers of an individual property. Installed-host scenes measure the root, the representative node, graph canvas and Substitute frame when those elements are present. [Property names](../../Sugar/frontend/comfyui/ui/core/ComfyStyleProperties.ts) · [Live measurements](../../Sugar/tests/comfy_contract/support/LiveComfy.ts)

A before-and-after comparison resolved every changed reference in all 46 independently transpiled modules and compared the resulting syntax. All matched. Chromium and Firefox each produced byte-identical CSS for 16 style outputs from the original and refactored browser assets. All 44 focused assertions passed for accent selection, fallbacks, scope, host updates and Cube presentation. A change to the shared property owner selects the full host matrix and the historical appearance fixtures. [Accent host checks](../../Sugar/tests/surface/integration/accent_theme_host.test.ts) · [Historical fallbacks](../../Sugar/tests/surface/unit/cube_model_pill_appearance.test.ts) · [Selection checks](../../Sugar/tests/comfy_contract/integration/test_compatibility_impact.py)

The full presentation replay on the pinned host produced the same 87 passing checks and one Firefox Settings focus failure in the original and the refactored build. Sixty-four pairs of recorded presentation scenes matched under the suite's comparison rules. The Firefox focus failure remains visible in the report. A later 100-check replay also produced 99 passes on both builds and the same Firefox failure. A focused original-build replay recorded focus entering the SugarCubes search box, moving back to a native combobox and ending on the document body. Chromium retained focus on the search box.

## Workflow services and selected tabs

Twenty-two browser modules obtained the native extension manager directly. The host interface now owns that lookup. Projects read the current manager, store and document on every request. App mode retains its initial store and follows selection within that store. The historical tests cover read counts, a replaced getter value and the original error when a validated manager disappears on its second read. [Project workflows](../../Sugar/tests/authoring/unit/project_scripts.test.ts) · [App mode](../../Sugar/tests/frontend_core/unit/comfy_app_mode.test.ts)

On the original pinned build, opening a SugarCubes project selected its newly named native tab. Discarding it restored the prior tab list in its original order. Both Chromium and Firefox still reported the discarded project's filename through the native active-workflow getter. The installed test records tab membership, order and the host's selected-document value independently. [Installed project workflow](../../Sugar/tests/comfy_contract/integration/host-storage.live.ts)

On the pinned core and on 0.44.0, 0.45.0 and 0.46.0, both builds passed the installed project-tab check in Chromium and Firefox. All 16 paired outcomes matched across the project and native-member checks. The separate native-member check detected the existing shape differences on each newer release. Each pair used the same core, frontend and suite digest.

## Native Vue component identities

The compiled inventory traced 29 native component names across 23 consumers. The four exports required by the widget loader, the seven components recognized by field layout, and the nested select used by the model picker have different roles. Static checks follow each imported name to its declaration and flag direct names in field selectors and Vue tree lookups. Public PrimeVue names take precedence over compiled names during export lookup. Widget exports test the compiled name first. Tree traversal validates and re-reads each name before testing membership. Both the original and the refactor passed the field-layout and volatile-name examples and all 15 module-loader tests. [Component interface](../../Sugar/frontend/comfyui/ui/core/ComfyVueComponents.ts) · [Native loader tests](../../Sugar/tests/surface/unit/comfy_runtime_module_loader.test.ts)

Both builds passed all 12 installed component and renderer cases on the pinned host. On each of the three release frontends, the original and refactored builds exposed the existing projected-node loader and style transition failures. The native widget registry loaded on all three. In the first 0.46.0 run, Firefox on the original build timed out during browser setup before the widget registry assertion. The same frozen original passed that assertion on an isolated replay.

## GIMP connection readiness

Chromium and Firefox exercised the GIMP companion's Rust connection probe against the pinned core and ComfyUI 0.44.0, 0.45.0 and 0.46.0. Both builds passed all eight cases. The test opens the real loopback connection and independently measures the HTTP response and the types of its JSON fields. The source report identifies the `GET /system_stats` handler in ComfyUI and its three SugarCubes consumers. Local Rust fixtures reject an array in `system`, missing fields, invalid UTF-8, trailing data and a response body one byte over the 65,536-byte limit. [Connection fixtures](../../Sugar/tests/gimp/contract/companion_connection_test.rs) · [Installed connection test](../../Sugar/tests/comfy_contract/integration/host-storage.live.ts)

## Widget edit notifications and saved values

All 41 focused edit and notification tests and all 25 widget-storage tests passed on the original and the refactor. On the pinned core and on 0.44.0, 0.45.0 and 0.46.0, Chromium and Firefox each changed a native EmptyImage width from 32 to 64. The node received one notification for that widget with the previous and new values. Height stayed at 16, and both values survived serialization and reopening. All 16 paired browser outcomes matched across the edit and native-member checks, including the existing native-member failures on the three newer releases. [Installed edit scenario](../../Sugar/tests/comfy_contract/integration/host-members.live.ts) · [Widget storage cases](../../Sugar/tests/authoring/integration/workflow_widget_snapshot_capture.test.ts) · [Edit notification cases](../../Sugar/tests/surface/unit/prompt_widget_binding.test.ts)

## Native input sockets and groups

The graph member probe loads an EmptyImage linked to ImageInvert and a named group. The original pinned build supplied five observable input fields, seven group fields and three additional API fields in both browsers. The reference stores the types of the API fields. A shared receiver table links each measurement to source expressions on the same kind of object. A new typed receiver without an installed sample now fails the check with the source path and member. [Receiver table](../../Sugar/tests/comfy_contract/support/native-member-receivers.json) · [Browser reference](../../Sugar/tests/comfy_contract/support/reference-images/chromium/native-members.json)

## Missing frontend export and dialog appearance

Removing the `$el` export from the installed pinned frontend produced an incident even though SugarCubes could no longer initialize its dialogs. The unchanged frontend passed. The altered frontend reported `/scripts/ui.js#$el` as missing, identified the factory import at line 17 of its SugarCubes owner, and included its historical fixtures and expected behavior. Both arms used the same frozen SugarCubes production and test sources. The independent browser probe also passed on the unmodified original in Chromium and Firefox. [Incident drill](drill.py) · [Factory import](../../Sugar/frontend/comfyui/ui/dialogs/ComfyDialogElement.ts)

The original pinned build supplied separate references for opening a confirmation dialog by pointer and keyboard. Both browsers verified the labels, paragraphs, button actions, initial focus, focus-visible state and focus after dismissal. The native connection-socket references also measured both ends of the link before and after switching graph renderers. [Dialog scenario](../../Sugar/tests/comfy_contract/integration/workspace.live.ts) · [Socket coordinates](../../Sugar/tests/comfy_contract/integration/host-members.live.ts)

## Native graph-clear notification

On the pinned original, Chromium and Firefox observed one synchronous `graphCleared` event on the installed API with null detail and no warning. The native member references gained a single callable, `dispatchCustomEvent`. Tests also cover a missing hook, native exceptions, the receiver and the number of getter reads. The browser test invokes the same notifier used after clearing a Cube. [Installed notifier check](../../Sugar/tests/comfy_contract/integration/host-members.live.ts) · [Historical dispatcher cases](../../Sugar/tests/graph/unit/comfy_graph_clear_notifier.test.ts)

## Graph container and pointer layer

The original production code and the graph-container owner passed the same 26 focused tests. A canvas inside an ID-only layout container and a separate class-only pointer ancestor exercises both lookup paths. Other cases cover the immediate-parent and detached-canvas fallbacks, replacing a graph and avoiding duplicate listeners. Chromium and Firefox produced byte-identical stylesheet text before and after the container migration for the desktop frame, Substitute frame, PhotoPro workspace, light and dark accents, output pane and masonry. After waiting for the mounted output pane announcement, both builds recorded identical output-pane selector and computed-property values separately in Chromium and Firefox on the pinned host. The source inventory resolves typed references to the issuing owner and rejects raw native names in TypeScript, styles and markup. [Graph container](../../Sugar/frontend/comfyui/ui/core/ComfyGraphContainer.ts) · [Historical behavior](../../Sugar/tests/graph/unit/comfy_graph_container.test.ts)

## Graph redraw after applying a Flavor

On the pinned build and ComfyUI 0.44.0, 0.45.0 and 0.46.0, both browsers observed the native graph redraw both layers after the widget changed from 32 to 80. Reopening the workflow retained 80. The graph-clear notification also passed throughout. The native member probe passed on the pinned build and failed on the three newer releases in both browsers. All 24 outcomes matched on the original and refactored production builds with identical suite and host revisions per pair. [Installed Flavor scenario](../../Sugar/tests/comfy_contract/integration/authoring.live.ts) · [Redraw owner](../../Sugar/frontend/comfyui/ui/graph/ComfyGraphRedraw.ts)

## Native prototypes before extension startup

The pinned original host exposes writable, configurable group configure, draw and serialize methods, and a node collapse method with the same descriptor. Its canvas prototype lacks drawForeground. Chromium and Firefox independently recorded those five results while SugarCubes imports were held at the browser request boundary. The inventory links each method to its installing module and historical fixtures. The probe compares the descriptors before the extension can replace them. [Native prototype probe](../../Sugar/tests/comfy_contract/integration/prototypes.live.ts) · [Firefox baseline](../../Sugar/tests/comfy_contract/support/reference-images/firefox/native-prototypes.json)

## Full installed-host comparison

On the pinned host the original production tree and the refactored production tree each passed 99 of the same 100 checks. Both failed the Firefox settings-focus assertion. On ComfyUI 0.45.0 and 0.46.0 each production build passed 64 of 100 checks per release. Within each release the same 36 browser and scenario pairs failed. These runs used the same suite digest and host revisions within each pair. On 0.44.0 each build passed 63 of 100. Three results differed while acquiring the host or a module. Replaying those three scenarios sequentially on each build produced identical assertions in both browsers. The native link endpoints and installed module exports passed. The settings dialog measured 1295 × 719 against the 1352 × 808 reference on both builds, with exactly 185,544 differing pixels in Chromium and 185,807 in Firefox. On the same 0.46.0 core with standalone frontend 1.59.15 the same 61 of 100 checks passed on both builds. The only difference in normalized assertion evidence was a Firefox desktop-frame setup timeout. Both builds timed out before the frame measurement, and the candidate also recorded that SugarCubes setup had not finished. At upstream core `5f0d863aa0c5` with frontend 1.59.15, both builds passed the same 63 of 100 checks and recorded identical normalized assertion evidence in all 100 cases. The scoped graph-clear, redraw, graph-container and pristine-prototype checks above were qualified separately.

## Workflow persistence on four installed hosts

On the pinned host and ComfyUI 0.44.0, 0.45.0 and 0.46.0, Chromium and Firefox each saved the virtual Overrides card at x=320 and y=480 with a width of 400. All 16 observations across the original and refactored builds retained the unrelated workflow metadata, saved the EmptyImage node alone and restored the preceding serialization callback when Plugin Mode closed. The same browsers and host versions preserved managed group bounds and metadata through native configuration, retained the ordinary group when reopening and removed the orphaned managed group. [Overrides scenario](../../Sugar/tests/comfy_contract/integration/workflow-persistence.live.ts) · [Group scenario](../../Sugar/tests/comfy_contract/integration/prototypes.live.ts)

## Nested editor navigation

On the pinned original and refactored builds, Chromium and Firefox opened Swatch from its Fluent masonry card. Comfy kept the root graph object, displayed a different native graph and showed Compatibility as the current breadcrumb. Back restored the original root and its Swatch card. Both browsers also matched the five pristine native method descriptors with SugarCubes JavaScript excluded only for that measurement. [Installed editor round trip](../../Sugar/tests/comfy_contract/integration/editor-navigation.live.ts) · [Native graph identity](../../Sugar/frontend/comfyui/ui/surface/ComfyEditorGraph.ts)

On 0.44.0, 0.45.0 and 0.46.0, both builds passed six of eight checks per host in the focused navigation and persistence run. The missing Swatch Open control accounts for the other two checks on each build. On 0.46.0 the Chromium and Firefox traces both locate the failed Cube surface mount at `Sugar/web/comfyui/ui/surface/CubeSurfacePresenter.js:387` and report that Comfy frontend module discovery exceeded its bounded fetch count. The checkout throws that error in the module graph discovery routine. On the original build Firefox initially timed out during setup on 0.45.0 and 0.46.0. Isolated replays on each reached the masonry and confirmed the missing Swatch Open control. [Surface mount](../../Sugar/frontend/comfyui/ui/surface/CubeSurfacePresenter.ts) · [Module discovery](../../Sugar/frontend/comfyui/ui/surface/ComfyFrontendModuleGraph.ts)

## Browser errors in the alert

An installed replay of the Swatch scenario recorded zero SugarCubes browser errors on the pinned control. On ComfyUI 0.46.0 it recorded three errors in each browser. The Cube surface mount cited the same bounded-fetch failure in both. The report classified all six observations against the same scenario and browser on the control, attached their emitting assets, captured exception frames and included the expected editor behavior. A reporter fixture also introduces a SugarCubes error into an otherwise passing scenario. It opens the regression path, deduplicates repeated errors and clears the evidence on recovery. [Browser evidence](../../Sugar/tests/comfy_contract/support/BrowserDiagnostics.ts) · [Reporter qualification](test_report.py)

## Console header and icon painting

Both original and refactored builds decoded the Copy and Clear SVG masks at 16 × 16 in Chromium and Firefox. Both browsers matched the pinned console screenshot. On ComfyUI 0.45.0 the two builds produced pixel-identical 1400 × 32 headers in each browser after the masks had loaded. The expected header is 1416 × 32. Chromium counted 616 differing pixels against its reference and Firefox counted 612. [Console scenario](../../Sugar/tests/comfy_contract/integration/workspace.live.ts)

## Installed Vue functions and the projected card

The original and refactored builds each used Comfy’s installed Vue functions to mount a button, update it in place, dispatch two clicks and unmount it in Chromium and Firefox on the control and all three releases. Two candidate Firefox runs timed out during acquisition, one on the control and one on 0.45.0. Independent replays on those exact host pairs passed. Both browsers acquired the projected native component on the pinned control. Both builds failed to acquire it on each of the three newer releases. This distinguishes the working Vue functions from the projected-component discovery failure. [Installed Vue checks](../../Sugar/tests/comfy_contract/integration/native-host.live.ts) · [Runtime binding owner](../../Sugar/frontend/comfyui/ui/surface/ComfyRuntimeFunctions.ts)

## Portable theme values

On the pinned ComfyUI control, the original product and refactored product returned the same 66 nonempty computed CSS values for each of Fluent, Spectrum, PhotoPro and GIMP in Chromium and Firefox. Each comparison read the visible native EmptyImage node. All eight reference files come from the original product. For example, the control radii are 4 px for Fluent, 8 px for Spectrum, and 3 px for PhotoPro and GIMP. Browser-specific references retain the full color, typography, motion, shadow and control values. [Chromium references](../../Sugar/tests/comfy_contract/support/reference-images/chromium) · [Firefox references](../../Sugar/tests/comfy_contract/support/reference-images/firefox) · [Renderer transition](../../Sugar/tests/comfy_contract/integration/renderers.live.ts)

Both products subsequently passed all eight renderer scenarios on the pinned host with those reference files checked in. In each case the replacement card restored the measured roles after the trip through the canvas renderer. Both native and legacy screenshots matched the scenario's expectations.

## Native widget edits and registered node schemas

On the pinned host, both products passed all six installed checks for projected field editing, Unicode prompt editing, and export and spatial analysis of ImageScale and ImageCrop in Chromium and Firefox. The editor characterization fixtures preserved the selected root, historical fallback to the attached graph, read order, receiver, and the effect of a failing begin or finish. The modern schema implementation in Comfy moved from line 1986 in the development control to line 2270 in all three release checkouts. Its implementation fingerprint stayed the same. The source scanner locates the internal marker and the method implementation independently. [Widget transaction scenarios](../../Sugar/tests/surface/integration/native_widget_edit_transactions.test.ts) · [Schema behavior](../../Sugar/tests/comfy_contract/contract/test_node_registry_forms.py) · [Installed schema comparison](../../Sugar/tests/comfy_contract/integration/backend-shapes.live.ts)

The installed schema comparison also passed on 0.44.0, 0.45.0 and 0.46.0 in both browsers for both products. Each build failed the two editor scenarios in each browser on those releases. The initial candidate Firefox prompt run on 0.46.0 timed out. Its isolated replay matched the original result, with the editable prompt absent where the mounted editor should contain `sunlit garden`.

## Theme-role regression drill

A disposable copy of the pinned frontend applied a 471ms motion duration to the Fluent native node. Chromium passed the unchanged frontend and failed the altered one. The normal incident identified the scenario, browser, property and deviation from the original 150ms reference. Its structured evidence located the Fluent declaration at `frontend/comfyui/ui/surface/appearance/FluentThemeTokens.ts:107`. [Drill implementation](drill.py) · [Fluent token values](../../Sugar/frontend/comfyui/ui/surface/appearance/FluentThemeTokens.ts)

## Native subgraph recognition

The original and refactored products passed the same 58 tests across placement, editor selection, authoring, relations, native dimension metadata, and the Vue and canvas renderers. The fixtures exercise a changing getter, a method with its own `call` property, a truthy non-boolean result during canvas drawing, and a present noncallable predicate during widget promotion. [Historical cases](../../Sugar/tests/graph/contract/native_subgraph_predicate.test.ts) · [Canvas drawing](../../Sugar/tests/surface/integration/comfy_litegraph_node_card_renderer.test.ts)


## Native link socket ownership

Both products passed all 67 focused tests across connection restoration, dirty tracking, subgraph serialization, marker-era migration, Cube cloning, chain editing, relations, seed controls and preview discovery. A failing source-socket getter or invalid source slot stops connection capture before the target slot is read. Persisted subgraph tuples include an optional seventh parent ID. Marker-era migration reads fields by position and falls back to named fields on nullish values. [Connection capture](../../Sugar/tests/cube/unit/native_cube_connections.test.ts) · [Subgraph serialization](../../Sugar/tests/graph/unit/subgraph_serialization.test.ts) · [Marker migration](../../Sugar/tests/cube/integration/legacy_cube_workflow_extractor.test.ts)

Both products in Chromium and Firefox on the pinned host and releases 0.44.0, 0.45.0 and 0.46.0 restored Swatch's input and output boundary links when reopening its saved workflow. The test removes the cached socket link IDs and checks the endpoint identities after loading. It also checks SugarCubes' reconstruction from the saved positional form. [Workflow persistence](../../Sugar/tests/comfy_contract/integration/workflow-persistence.live.ts)

## Native card structure and visual fault localization

On the pinned host, both products found the card body, its enclosing wrapper, and the width and height field labels on initial mount and remount for all four styles in both browsers. All 51 focused tests passed on each product. Ten generated stylesheet strings, totaling 138,328 bytes, were byte-identical across the original implementation and the selector refactor. The label fixtures exercise accessible labels, visible text, a lookalike test ID and a nested card. [Card contract](../../Sugar/tests/comfy_contract/integration/renderers.live.ts) · [Field label cases](../../Sugar/tests/surface/unit/native_node_field_labels.test.ts)

A disposable change to the pinned frontend overrode Fluent’s motion duration. The control passed. Chromium measured `--sc-motion-fast` at 471ms on both the mounted and remounted node against the original 150ms. In each phase the incident identified the matching declaration on the measured element, its selector, `!important` priority, stylesheet and rule index, and the SugarCubes Fluent token source. [Fault qualification](drill.py) · [CSS evidence](../../Sugar/tests/comfy_contract/support/ThemeRoleEvidence.ts)

## Graph history and native card actions

Eight local suites passed all 51 history and editing cases on both the original and refactored products. Among them, a nested relation write that throws still finishes on its original graph using the replacement hook, and a seed field invokes the freshly resolved callable with the graph as receiver. The Cube history fallback resolves each receiver independently during installation. [Relation transaction](../../Sugar/tests/relations/integration/native_prompt_links.test.ts) · [Native seed control](../../Sugar/tests/surface/unit/native_seed_control.test.ts) · [Cube history](../../Sugar/tests/cube/integration/comfy_cube_history_adapter.test.ts)

Ten suites covering the native action controls and persisted links passed all 90 cases on each product. The stylesheet comparison covered 13 outputs, including PhotoPro card and control CSS. They matched across all 238,108 bytes after resolving each checkout's local font URLs to the same installed SugarCubes route. [Native titlebar behavior](../../Sugar/tests/surface/unit/native_card_titlebar.test.ts) · [Cube footer replacement](../../Sugar/tests/surface/integration/comfy_vue_cube_node_host.test.ts)


Both original and refactored builds passed all eight style transitions with the additional native chevron check on the pinned host. After returning from Nodes 1.0, clicking the remounted chevron changed the graph node’s collapsed flag to true, and a second click restored it to false. All four authored fields remained available. [Renderer transitions](../../Sugar/tests/comfy_contract/integration/renderers.live.ts)

## Installed server startup and socket behavior

Both products reported the native listener’s return before SugarCubes acknowledged node registration. The check passed in Chromium and Firefox on the pinned host and releases 0.44.0, 0.45.0 and 0.46.0. A failed native start, a changed signature, argument forwarding and the page fallback are covered by the backend fixtures. [Installed server test](../../Sugar/tests/comfy_contract/integration/backend-shapes.live.ts) · [Backend fixtures](../../Sugar/tests/backend_api/integration/test_self_update_routes.py)

All 48 focused socket consumer tests passed on the original and refactored product. A zero ID survives reconstruction. An empty native output array takes precedence over a singular output. Card projection reads plural IDs before the singular ID and retains duplicates. Both browsers on the pinned original reconstructed numeric link ID 1 and string node IDs `"1"` and `"2"` from the live EmptyImage and ImageInvert sockets. [Reconstruction fixtures](../../Sugar/tests/graph/unit/native_socket_link_reconstruction.test.ts) · [Projection fixtures](../../Sugar/tests/surface/unit/native_socket_link_projection.test.ts) · [Installed wire](../../Sugar/tests/comfy_contract/integration/authoring.live.ts)

A disposable copy duplicated the existing `Comfy.ClearWorkflow` access on one source line and regenerated its inventory. The list of dependencies stayed identical. The ownership check failed, named the command adapter and reported columns 21 and 44 on line 169, with the count increasing from one to two. The direct-registration fixture also confirms that Comfy's documented registration call retains the ownership of its declared extension. [Ownership check](../../Sugar/tools/compatibility/ownership.py) · [Compiler fixtures](../../Sugar/tests/comfy_contract/integration/test_live_inventory.py)

## Advanced disclosure on an installed graph

On the pinned host the native width field started closed on both products in Chromium and Firefox. On ComfyUI 0.46.0 it started open on both products in both browsers. The first assertion identifies that difference in initial appearance. The separate history assertion passed in all eight runs. Each real change called `beforeChange` with the old state, `afterChange` with the new state, and refreshed the field. Requesting the already selected state emitted nothing. The test attaches the initial value and ordered events. [Installed disclosure test](../../Sugar/tests/comfy_contract/integration/host-members.live.ts)

## Upstream revision 026ed501e0ac

The monitor discovered ComfyUI `026ed501e0acf92f3066cfe5075ca3b85629e31e` with frontend 1.59.15. The original extension passed 77 of 116 checks and the refactored build passed 74 using the same test sources. All seven differences in outcome involved a Firefox timeout. Replaying those seven checks on the same core, frontend and frozen products gave the same three passes and four failures on both builds.

Both builds reopened the correct project, registered the expected commands and saved Plugin Mode Overrides. Both missed the masonry prompt editor and left the settings search field inactive. The Spectrum card measured 270 × 297 pixels against its 270 × 299 reference on both builds. The GIMP card measured 270 × 337 against its 270 × 294 reference and missed an authored field on both initial mount and return from the canvas renderer. The replay preserves these existing regressions as repair evidence. [Prompt scenario](../../Sugar/tests/comfy_contract/integration/prompt.live.ts) · [Renderer transitions](../../Sugar/tests/comfy_contract/integration/renderers.live.ts) · [Settings scenario](../../Sugar/tests/comfy_contract/integration/workspace.live.ts)

## Native image and mask samples

Both products passed all six preview checks on the pinned host and on 0.44.0, 0.45.0 and 0.46.0. Each browser uploaded the image through Comfy and read the result from SugarCubes. The tests compare the decoded channel values and dimensions, including the complete RGB and alpha samples for a source with no alpha channel. [Installed preview checks](../../Sugar/tests/comfy_contract/integration/input-media.live.ts)

## Native Python call forms

Both products passed all 20 calling conventions in Chromium and Firefox on the pinned host and on 0.44.0, 0.45.0 and 0.46.0. A disposable core renamed the user-file resolver’s `create_dir` keyword to `make_dir`, retaining the method and its body. Nineteen checks passed. The alert isolated `userFiles.get_request_user_filepath(_, _, create_dir=_)`, showed the installed signature and identified `NativeUserFiles.get_request_user_filepath` in SugarCubes. The incident located the changed implementation in `app/user_manager.py:72`. The pinned host also located the mesh writer in `comfy_extras/nodes_save_3d.py:79`. [Fault drill](drill.py) · [Installed Python checks](../../Sugar/tests/comfy_contract/integration/backend-shapes.live.ts)

On the pinned host, both products received the worker’s updater notification over Comfy’s native websocket. Removing the subscription before a second event left the listener silent. Both pinned Firefox runs initially timed out acquiring the loaded page and passed on isolated replay. The same outcomes passed on all three recent releases, including a Firefox replay on 0.45.0. [Websocket scenario](../../Sugar/tests/comfy_contract/integration/backend-shapes.live.ts)

## Native graph mutation

Ten consumer suites passed all 72 tests on both products. Overrides read insertion before removal, reread the live insertion function when placing the node and called removal on the original graph during cleanup. The same fixtures cover stale groups, Cube creation, marker-era migration and replacement hooks on the root graph. [Overrides placement](../../Sugar/tests/relations/integration/plugin_override_graph_surface.test.ts) · [Root graph mutation](../../Sugar/tests/authoring/unit/comfy_cube_root_mutation_adapter.test.ts)

On both products, Chromium and Firefox observed native insertion, removal and listener cleanup on the pinned host and on 0.44.0, 0.45.0 and 0.46.0. The Override placement scenario passed on the same hosts. The original Firefox observer run on 0.44.0 timed out during extension setup. Isolated observer replays passed on both products. [Installed graph observer](../../Sugar/tests/comfy_contract/integration/host-members.live.ts)

On the same four hosts, adding a queue output placed the native image loader in view and retained its tagged output filename in the saved workflow. The original 0.44.0 Firefox run timed out during setup and both isolated replays passed. [Queue output scenario](../../Sugar/tests/comfy_contract/integration/execution.live.ts)

## Mesh output return shape

The original pack and refactor each passed 46 of 50 targeted checks on core `026ed501e0acf92f3066cfe5075ca3b85629e31e` with frontend 1.59.15. Both failed only the textured and vertex-colored mesh outcomes, in both browsers. Comfy recorded the prompt as successful. SugarCubes logged a four-value unpack failure and returned no GLB artifacts.

The pinned core’s `comfy_extras/nodes_save_3d.py:72` returns vertices, faces, colors and UVs. In 0.44.0, 0.45.0, 0.46.0 and the tested upstream head, line 101 returns normals in the fifth position. The two-argument signature is unchanged. A repair belongs in the mesh preview adapter where it consumes the batch result. Preserve the four-field form for older hosts and qualify the five-field form against the same recovered vertices, triangle indices, colors, UVs and material. [SugarCubes mesh consumer](../../Sugar/sugarcubes/runtime/model_output_preview.py) · [Installed mesh output test](../../Sugar/tests/comfy_contract/integration/model-output.live.ts)


Both material variants passed in both browsers on the pinned host. On 0.44.0, 0.45.0 and 0.46.0, both products lost both previews in both browsers. Pairing the independently released frontend 1.59.15 with 0.46.0 also gave 46 passes and the same four failures on both products. These comparisons used identical test sources and host revisions for each pair.

The incident report for the pinned host versus upstream included a passing user-file operation, both failing mesh cases, the native return fields and source line, the exception in the local consumer, and the historical four-value contract with its repair fixtures. [Mesh fixture and host measurements](../../Sugar/tests/comfy_contract/support/host_mesh_fixture.py)

## Native node property edits

The original pack and the refactor each passed 42 tests across seven consumer suites. Import gave a matching widget the first edit, accepted a setter that returned false, and declined to invent an undeclared input when the setter threw. Serialized extras and Flavors could create properties. A throwing change notification preserved the committed value. In both marker lookup paths the native setter could install a replacement record and received the expected reads and writes. [Import fixture](../../Sugar/tests/graph/unit/comfy_cube_graph_builder.test.ts) · [Marker fixture](../../Sugar/tests/graph/unit/cube_marker_property_updates.test.ts)

Both products passed the two installed Flavor scenarios in Chromium and Firefox on the pinned host and releases 0.44.0, 0.45.0 and 0.46.0. The native width widget retained its edited value after reopening. On the same native node, an edit with no matching widget created a property, preserved its boolean false value during Flavor collection and restored it on reload. [Installed Flavor scenarios](../../Sugar/tests/comfy_contract/integration/authoring.live.ts)

## Installed model detection and probe history

Both products passed all 54 focused checks in Chromium and Firefox on the pinned host and on 0.44.0, 0.45.0 and 0.46.0. The same 54 checks passed on both products at core `026ed501e0ac` and with the independently installed frontend 1.59.15 on 0.46.0. Each browser bound 26 distinct native Python argument forms, including the actual `metadata=` keyword used by model detection. In the public model catalog, a two-tensor synthetic SD3 checkpoint appeared as SD3 with tensor-shape provenance. A second checkpoint with unrecognized tensors had no architecture classification. [Installed call forms](../../Sugar/tests/comfy_contract/integration/backend-shapes.live.ts) · [Model catalog outcome](../../Sugar/tests/comfy_contract/integration/startup.live.ts)

On the same four hosts both browsers submitted a real spatial measurement on both products. The two probe dimensions were 128 × 64 and 192 × 128 with unit scale. The probe removed its own queue history, retained a separately submitted prompt and rejected reuse of the released token. [Spatial measurement and cleanup](../../Sugar/tests/comfy_contract/integration/execution.live.ts)

A frozen copy of the suite ran the keyword-rename drill with all 26 forms. The control passed every form. The changed host passed 25 and failed only the user-file resolver. The generated incident identified both keyword names, the installed implementation and the local declaration. [Reproducible keyword drill](drill.py)

## Native widget edits and callback ownership

The original pack and the refactor each passed 107 tests across 14 consumer suites. A relation edit calls the widget with its node and current canvas after assigning the value, then notifies the node and redraws. Repeating the value does nothing. If the callback throws, the assigned value stays and the later notification and redraw do not run. A dimension edit supplies one argument with the widget as receiver. The media picker forwards the original receiver, arguments and return value, and keeps a replacement installed by another observer when it releases the field. [Relation edits](../../Sugar/tests/relations/unit/native_relation_inventory.test.ts) · [Dimension edits](../../Sugar/tests/input_canvas/integration/canvas_resolution_dialog.test.ts) · [Media picker lifetime](../../Sugar/tests/input_canvas/integration/masonry_mask_bindings.test.ts)

The installed dimension callback and workflow round trip passed in both browsers for both products on the pinned host and 0.44.0, 0.45.0 and 0.46.0. The callback ran on the native widget, received 64 as its only argument and saw the assigned value. The change notification reported the previous width of 32. Both saving and reopening retained dimensions of 64 × 16. [Installed width edit](../../Sugar/tests/comfy_contract/integration/host-members.live.ts)

## Projected prompt text and paint

On the pinned frontend, Chromium and Firefox placed the caret on the last line of a three-line projected prompt. Pressing Up reached the blank middle line. Typing there and closing and reopening masonry restored all three lines with the edit intact. Both products passed. On 0.44.0, 0.45.0 and 0.46.0, neither product mounted the editable prompt in either browser. The failure identifies the missing editor before any keyboard action. [Installed multiline edit](../../Sugar/tests/comfy_contract/integration/prompt.live.ts)

A pinned-host drill changed two custom properties on a mounted prompt chip. The interaction and screenshot check still passed. The incident reported the chip and both computed-value changes from unset to `rgb(211,11,44)`, including the numeric reorder slot. The JSON identified the active recipe and preview source lines that reference those properties. [Prompt paint drill](drill.py) · [Recipe](../../Sugar/frontend/sugarprompt/editor/src/reorder-native-recipe.ts) · [Preview](../../Sugar/frontend/sugarprompt/editor/src/reorder-preview.ts)

## Projected node layout and browser source attribution

Both products passed 23 local tests for acquiring the native renderer and preserving its layout reference. Closing and remounting a projected loose node twice on the pinned host also passed in Chromium and Firefox. After each close, a physical header drag moved the graph card and the serialized workflow node by the same distance after accounting for zoom, within one CSS pixel. The fixtures separately verify that duplicate teardown hooks, a different store or a different node ID are rejected, and that older bodies without a cleanup hook remain usable. [Installed drag](../../Sugar/tests/comfy_contract/integration/workspace.live.ts) · [Historical cleanup bodies](../../Sugar/tests/surface/unit/projected_layout_lifetime.test.ts)

On 0.44.0, 0.45.0 and 0.46.0 neither browser mounted the projected control on either product. The Chromium execution comparison identified `NativeRendererCompatibilityError` in the loader. The pinned replay reached `extractVueNodeData`, `render` and `requestSlotLayoutSync` there. The incident includes those observed calls alongside the missing control and the local repair instructions. The machine-readable evidence compares each browser and scenario independently, including functions in files that ran on both hosts. [Execution comparison](execution_paths.py) · [Loader](../../Sugar/frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.ts)

On the same pinned multiline prompt scenario, the earlier Chromium measurement attributed no calls to individual SugarPrompt sources. Reading the source boundaries in the installed JavaScript attributed calls to 246 authored SugarPrompt modules, including `prepareNativeReorderRecipes` in the active recipe and `reorderPresentationEffect` in the preview. An additional comparison held both product and suite digests fixed between the pinned frontend and 0.46.0. Chromium reached 246 SugarPrompt modules on the pinned editor and 46 on 0.46.0. Neither of the two reorder functions ran on 0.46.0. The same comparison passed ordinary paste and rejected a buried Cube in both browsers on both hosts. The measurement excludes vendor functions and merges calls reached through multiple chunks. [Browser measurements](../../Sugar/tests/comfy_contract/support/BrowserSourceCoverage.ts)

## Native selection, viewport movement and updater delivery

The original pack and the refactor each passed 12 local selection and menu tests. On the pinned host and ComfyUI 0.44.0, 0.45.0 and 0.46.0, both products passed six installed checks per host. Chromium and Firefox verified that selecting and deselecting a card changed the availability of Create SugarCube from Selection. They also opened the native menus in both renderers. [Installed menus and selection](../../Sugar/tests/comfy_contract/integration/menus.live.ts)

A real viewport drag of 24 pixels horizontally and −12 vertically changed the graph offsets by the expected zoom-adjusted amounts. A worker-thread updater notification reached the subscribed WebSocket listener, and releasing the listener stopped delivery. Both checks passed in both browsers on both products on the pinned host, 0.45.0, 0.46.0, core `026ed501e0ac` and the independently installed frontend 1.59.15. On 0.44.0 the first candidate Firefox run timed out waiting for extension setup before exercising the listener. A repeat of both products with the same sources passed all four checks on each. [Viewport drag](../../Sugar/tests/comfy_contract/integration/host-members.live.ts) · [Updater delivery](../../Sugar/tests/comfy_contract/integration/backend-shapes.live.ts)

## Captured values on both hosts

The installed mesh incident was replayed through the comparison job from frozen source digests. The pinned textured and vertex-colored checks captured two decoded GLBs each. Each upstream failure captured a missing file list and the native mesh provider's five-element return value, including tensor shapes, the defining file and line. The comparison artifact retains the complete measurements from the passing and failing runs. [Mesh output scenario](../../Sugar/tests/comfy_contract/integration/model-output.live.ts) · [Host state comparison](host_state.py)

## Native clipboard placement and rejection

The original pack and the refactor each passed eight local clipboard tests. On the pinned host and 0.44.0, 0.45.0 and 0.46.0, both browsers pasted an ordinary EmptyImage at graph coordinate (540, 320) with its saved widget values. A second paste carrying a Cube inside an ordinary subgraph was rejected before the workflow gained a node or definition. Each product passed both outcomes on all four hosts. [Installed clipboard](../../Sugar/tests/comfy_contract/integration/authoring.live.ts) · [Guard lifetime and preflight](../../Sugar/tests/cube/contract/comfy_cube_host_mutation_guard.test.ts)

## Drawing surface, Cube sockets and picker creation

The original pack and refactor each passed 57 tests across seven drawing-surface consumer suites. On the pinned installation both browsers measured the expanded EmptyImage frame from (100, 70) to (370, 246). The immediate collapsed and reopened measurements matched. On 0.44.0, 0.45.0 and 0.46.0 both products measured a bottom edge of 278 in both browsers. An initial 0.45.0 original-host launch received a malformed HTTP status before Comfy started serving. An independent launch on the same frozen sources completed both browsers. Their relative bounds checks still passed. The pinned-coordinate assertion exposed the 32-pixel change. Replaying the 0.46.0 run through the reporter showed the differing field at the first capture and identified the two later renderer measurements that the failed assertion prevented. [Frame measurements](../../Sugar/tests/comfy_contract/integration/host-members.live.ts) · [Host-state comparison](host_state.py)

The pinned Invert Cube placed input 0 at 12 CSS pixels and output 0 at 20 pixels. Both browsers retained the positions after switching from Vue to the legacy renderer and back. The checked-in images come from the original pack with the graph displayed at a saved unit zoom. Both passed an independent replay on that same pack, including the remount. On 0.44.0, 0.45.0 and 0.46.0 neither product mounted the Cube card in the earlier paired socket check. [Cube port test](../../Sugar/tests/comfy_contract/integration/editor-navigation.live.ts) · [Chromium reference](../../Sugar/tests/comfy_contract/support/reference-images/chromium/invert-cube-graph-ports.png) · [Firefox reference](../../Sugar/tests/comfy_contract/support/reference-images/firefox/invert-cube-graph-ports.png)

On the pinned host, Chromium and Firefox both read retained terminal lines, received subsequent output and verified that a closed listener received no later messages. The native picker returned a detached Invert subgraph with one IMAGE input and output, its authored Cube identity, the requested title and the position (360, 260). Ordinary EmptyImage creation still delegated to Comfy. [Console delivery](../../Sugar/tests/comfy_contract/integration/backend-shapes.live.ts) · [Native picker](../../Sugar/tests/comfy_contract/integration/native-host.live.ts)

## Output files, graph history and workspace geometry

Both products retrieved the original bytes of a 2 × 1 PNG named `compat + % & #.png` in a nested subfolder through both file-view routes. Chromium and Firefox passed on the pinned frontend and on ComfyUI 0.44.0, 0.45.0 and 0.46.0. Pairwise comparison found the same request path, decoded size, filename, content type and bytes on each host. Both products also passed 43 local checks covering the URL consumers and Cube state transfer. [Installed media test](../../Sugar/tests/comfy_contract/integration/input-media.live.ts) · [File-view owner](../../Sugar/frontend/comfyui/ui/core/ComfyFileView.ts)

On those same four hosts, both browsers switched the saved workflow to masonry and back, preserving the active root document and native undo and redo depths. The original 0.44.0 Firefox run separately emitted three background model-settings request errors. The matching refactor run passed the same history assertions without those messages. The per-browser receipt retains that difference. Historical fixtures cover a missing root, a replaced getter, a primitive root and the distinct thumbnail fallback. [Installed history test](../../Sugar/tests/comfy_contract/integration/host-storage.live.ts) · [Frame capture](../../Sugar/tests/surface/unit/substitute_frame_controls.test.ts) · [Thumbnails](../../Sugar/tests/model_library/unit/model_output_thumbnails.test.ts)

At a 1440 × 900 viewport, the original graph panel measured 1053 pixels wide with the output pane open. At 1190 × 900 it measured 803 pixels. The pane measured 320 pixels at both sizes and closing it restored the graph panel to 1123 pixels. Chromium and Firefox independently replayed their checked-in references on the original installation. Both products then passed all six browser checks for these measurements, the Cube sockets across renderer remounts, and native card dragging across two masonry visits. [Workspace checks](../../Sugar/tests/comfy_contract/integration/workspace.live.ts) · [Chromium layout reference](../../Sugar/tests/comfy_contract/support/reference-images/chromium/output-workspace-layout.json) · [Firefox layout reference](../../Sugar/tests/comfy_contract/support/reference-images/firefox/output-workspace-layout.json)

## Native registration, progress and member changes

The original and refactored pickers each retired and restored the Invert type while keeping ordinary EmptyImage registration available. Generation progress reached 50 percent on the named running node and delivered the expected 2 × 1 preview. On the pinned host the initial Firefox refactor member probe timed out during browser setup. Both independent Firefox replays passed. The original 0.44.0 Firefox picker also timed out during setup. Both copies passed its isolated replay. [Type registration](../../Sugar/tests/comfy_contract/integration/native-host.live.ts) · [Generation progress](../../Sugar/tests/comfy_contract/integration/queue-progress.live.ts)

The installed member snapshots on 0.44.0, 0.45.0 and 0.46.0 showed eight differences from the pinned host. The graph lost its `_links` map. Group bounds, group position, group size and node position changed from typed-array views to objects. Node rendering size changed from a typed-array view to an array. The widget’s `advanced` and `hidden` fields changed from undefined to booleans. An initial 0.45.0 Chromium original timed out during setup. Both isolated Chromium runs reached the member assertion and produced snapshots. [Member probe](../../Sugar/tests/comfy_contract/integration/host-members.live.ts) · [Pinned reference](../../Sugar/tests/comfy_contract/support/reference-images/chromium/native-members.json)

## Incomplete run drill

A real Playwright run with a nine-second deadline recorded one passing check, a 12-to-44-pixel failure and two unfinished checks. The control completed all four. The reporter retained the expected and observed values, the fixture, the intended socket position, the local owner and the repair instructions. A separate reporter test interrupts the control and verifies that its completed checks still establish the comparison for the candidate. [Timeout and reporting tests](test_report.py)
