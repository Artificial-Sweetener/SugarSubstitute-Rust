# What still needs an installed Comfy check?

This planning audit uses the November 30 qualification of SugarCubes. The unit of work is an independently breakable outcome on a particular host interface. One workflow can verify several outcomes. A changed outcome on a newer installation is already detected and belongs in regression triage.

## What can be planned now

Of 226 reviewed interfaces, 160 explicitly name at least one installed scenario. I checked the other 66 against fixture intent, scenario source and the recorded run. The resulting dispositions apply to the stated checkpoint of each interface. They do not imply that every fallback in an interface was exercised.

| Shared setup | Reuse an installed assertion | Keep the historical fixture | Extend an existing workflow | Distinct setup | External |
| --- | ---: | ---: | ---: | ---: | ---: |
| Graph restore and draft recovery | 4 | 6 | 1 | 1 | 0 |
| Queue and artifact fidelity | 0 | 2 | 7 | 1 | 0 |
| Backend startup, storage and registration | 2 | 4 | 4 | 1 | 0 |
| Projected fields, picker and renderer | 2 | 7 | 8 | 1 | 0 |
| Frame, menus and native settings | 4 | 0 | 9 | 0 | 0 |
| Editor transport and desktop shell | 1 | 0 | 0 | 0 | 1 |
| **Total** | **13** | **19** | **29** | **4** | **1** |

The 29 proposed checkpoints have 23 existing scenario contracts to build on. The four distinct setups exercise startup recovery across two native draft indexes, saved file contents under Comfyâ€™s metadata privacy setting, the private system-user storage location, and the grid under overlapping desktop cards at different native opacity settings. The GIMP companionâ€™s real readiness check already asserts the HTTP status, JSON shape and native probe result. The Photoshop shell color check belongs to UXP. [Decisions for each interface, fixture and scenario](planning-decisions.json) Â· [Readiness assertion](../../Sugar/tests/comfy_contract/integration/host-storage.live.ts#L146)

### Recommended implementation order

1. **Graph restore and queue terminal events.** Reuse the saved-workflow, input-association and queue fixtures. Switch workflows with a notification pending. Assert that the old event is ignored, the restored input node binds exactly once, and change tracking resumes. For the queue, interrupt a running job, run one that errors, then reconnect after a missed terminal event. Compare the prompt ID, terminal state and number of updates. The live suite already exercises start, success and cancellation of a waiting job. These additional checkpoints address distinct paths through the same owners. [Graph callbacks](../../Sugar/frontend/comfyui/ui.ts#L478) Â· [Queue events](../../Sugar/frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowEventAdapter.ts#L88)
2. **Persistence and file boundaries.** Share one controlled configuration across the directory, metadata, seed and saving checks. Assert persisted bytes or decoded metadata, including the full seed selected from a finished job. Exercise the privacy preference in both configurations. Exercise draft recovery on startup with known native draft times. Compare the chosen draftâ€™s content as well as its name. [Draft reader](../../Sugar/frontend/comfyui/ui/workflow/infrastructure/ComfyWorkflowDraftTimes.ts) Â· [Image metadata policy](../../Sugar/sugarcubes/comfy/image_metadata.py)
3. **Projected editing and the native renderer.** Use one mounted Cube to change the native widget list and refresh the choices while a field has focus. Check the replacement value, menu contents, focus, and disposal independently. Include node registration order with the native picker test. The existing detached-Cube/ordinary-node assertion can be reused. Exercise a read-only Cubeâ€™s actual node menu separately from the canvas menu. [Picker assertion](../../Sugar/tests/comfy_contract/integration/native-host.live.ts#L446) Â· [Hook expectations](../../Sugar/tests/comfy_contract/support/extension-hooks.json)
4. **Frame, settings and optional hosts.** Share a native toolbar replacement and a settings dialog across the lifecycle checks. Verify late mounts, run state, returned focus, keyboard rebinding and the restored preview method. Inspect the native manager panel only on a host that actually supplies its command. The frame fixture already verifies dispatch. System accent needs an editor-declared capability. Exercise the installed Comfy pageâ€™s response to that declaration independently of the editorâ€™s OS integration. [Frame fixture](../../Sugar/tests/surface/integration/substitute_frame_lifecycle.test.ts#L163) Â· [Settings scope](../../Sugar/tests/comfy_contract/support/setting-behaviors.json)

The registration, optional Manager, event and renderer findings overlap the setup groups above. Their list names the specific triggers. Adding the number of hooks, source findings and proposed checkpoints together would count shared work multiple times. Use focused Chromium checks for a batch and qualify the complete integrated change once.

## What the source audit established

The scanner examined 2,830 authored files. Starting with its 1,650 pending observations, the audit retained every original source, line, column, expression and neighboring contract. It traced typed members to declarations and installed receiver snapshots, checked selected graph and canvas consumers against the pinned frontend source, and distinguished upstream markup from a matching class name in a local query.

| Finding about the observed operation | Observations | Planning consequence |
| --- | ---: | --- |
| Identified Comfy interface | 299 | 66 provider keys grouped into 17 outcome families. Each family has an existing scenario and a decision about its remaining states. |
| SugarCubes implementation or protocol | 154 | Follow the actual host adapter once. For example, Flavor commands call SugarCubesâ€™ own graph projection. |
| Browser, library, OS or editor interface | 195 | Retain the local or peer fixture. A separate Comfy mount or transport can still matter. |
| Selector also present in pinned Comfy markup | 108 | Compare the actual receiving root with the upstream producer. Matching a generic class on two elements cannot establish ownership. |
| Receiver or scope still unverified | 894 | Resolve the grouped provider questions below before adding cases. |

The **1,002 outstanding source observations** in the last two rows occupy **752 distinct start locations across 299 files**. There are 445 observations of DOM queries without a traced producer, 108 markup matches awaiting receiver confirmation, 440 receiver or replacement questions, seven Python observations and two CSS or bundle observations. Duplicate recognizers and overlapping spans are preserved in the evidence. None of these numbers estimates a count of independently missing behaviors.

- For DOM lookups, resolve the root once for a component and follow its replacements. For example, SugarCubesâ€™ GIMP-style custom element queries its own shadow root. A similarly spelled query inside a native menu can depend on upstream markup. Start with breadcrumb/menu ownership, restricted native choices and image reveal.
- For graph and canvas members, follow the actual constructor or injection and find the native method it invokes. Start with callback installation, forwarding and restoration across graph replacement. The private LiteGraph methods for before/after edits, mouse handling, rendering and subgraph conversion are indexed against the pinned frontend.
- For Python, distinguish a protocol supplied by the producing node from Comfy core. Reading a meshâ€™s vertices does not establish which node supplied them. Calling the native GLB writer is a separate Comfy dependency. Preserve the encoded-file branch when planning the mesh check.

Close a source group when its provider is established and a named assertion covers the relevant outcome, a historical fixture covers its alternate form, or the operation belongs outside the upstream canary. If it introduces a new host-dependent outcome, add a checkpoint to the corresponding batch with its expected state. The total number of uncovered Comfy behaviors across all sources remains unknown.

## How to read and reproduce the evidence

The 147 installed contracts expand to 182 scenario names across 12 browser/host combinations. The audit reconciles all 2,184 terminal receipts. It finds assertion sites in all 182 current scenario definitions, including assertions in same-file helpers, and reads actual expectation events from 426 retained traces. A successful scenario without an individual trace verifies its terminal outcome. Static assertion locations do not prove an optional branch ran. A failed scenario can still contain earlier successful checkpoints. The inventory associates 567 unique fixture references with reviewed interfaces. Fixture registration alone supplies no new execution result.

For example, on Chromium/0.46.0 the prompt relation case first fails at its two-editor assertion. Editing, linking and unlinking remain unobserved in that run. The Properties-panel case reached five assertions successfully before its visibility assertion failed. Its later restore assertion was reached on the passing control. Those cases already detect breakage. Adding duplicate tests would leave the downstream uncertainty intact. The qualification notes retain the corrected reference-file and palette replays separately from this frozen matrix. [Prompt assertion](../../Sugar/tests/comfy_contract/integration/authoring.live.ts#L168) Â· [Properties assertion](../../Sugar/tests/comfy_contract/integration/native-controls.live.ts#L271) Â· [Qualification and supplemental runs](QUALIFICATION.md)

From the worktree root, run the following with the retained qualification directory and a local ComfyUI_frontend Git checkout containing the pinned frontend tag. Sugarâ€™s installed TypeScript package supplies the source parser.

```powershell
python .github/compatibility/coverage_audit.py $qualification $frontendCheckout $output
```

The output includes `interface-plan.md` for the human-readable plan, `provider-worklist.md` for grouped investigations, `source-observations.json` for individual source evidence, `interface-evidence.json` for fixtures and ownership, and `scenario-receipts.json` for each hostâ€™s observations and reached assertions. The audit is independent of normal checks and the hosted canary.
