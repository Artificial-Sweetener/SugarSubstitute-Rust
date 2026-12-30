//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
/** Compose reusable source capture with image and mask interpretation, persistence and masonry presentation. */
import type { CanvasMaskHost, CanvasSourceHost } from '../../core/embedded/CanvasRuntime.js';
import { untilDelivered } from '../../core/RequestDelivery.js';
import { CanvasSourceCapture } from '../application/CanvasSourceCapture.js';
import { CanvasSourcePreviews } from '../application/CanvasSourcePreviews.js';
import { InputSourcePreparation } from '../application/InputSourcePreparation.js';
import { BrowserCanvasSourceAssets } from './BrowserCanvasSourceAssets.js';
import { LegacyMaskMigration } from './LegacyMaskMigration.js';
import { ComfyInputSourceDefaults } from './ComfyInputSourceDefaults.js';
import { ComfyInputLoaders } from './ComfyInputLoaders.js';
import { ComfyInputPreparation } from './ComfyInputPreparation.js';
import { MasonryInputHost } from './MasonryInputHost.js';
import type { ComfyInputBindingPorts } from './ComfyInputBinding.js';
import { ComfyInputBindings } from './ComfyInputBindings.js';
import { BrowserInputPreviews } from './BrowserInputPreviews.js';
import { BrowserInputRasters } from './BrowserInputRasters.js';
import { BrowserMaskEditing } from './BrowserMaskEditing.js';
import { InputRasterTransforms } from '../application/InputRasterTransformCache.js';
import { MaskInputPreparation } from '../application/MaskInputPreparation.js';
import { ComfyMaskInputPreparation } from './ComfyMaskInputPreparation.js';
import { PreparedInputPromptClient } from './PreparedInputPromptClient.js';
import { ComfyInputReturnPreparation } from './ComfyInputReturnPreparation.js';
import { ComfyInputAssociations } from './ComfyInputAssociations.js';
import type { ComfyGraph } from '../../types/graph.js';
import type { MemoryBudgetRegistry } from '../../core/memory/MemoryBudgetRegistry.js';
import type { CanvasWorkflowHost } from '../../../../../integrations/contracts/CanvasWorkflowSurfaces.js';
import type { InputCanvasCapabilities } from '../application/InputEditorPorts.js';
import type { WorkflowSurfaceNotice } from '../application/WorkflowSurfaceProvisioning.js';
import { createWorkflowSurfaces, type WorkflowSurfaces } from './WorkflowSurfaceComposition.js';

/** Supply host capabilities and native root access at the composition boundary. */
export interface CanvasInputHostOptions {
  readonly document: Document;
  host(id?: string): CanvasSourceHost | null;
  readonly canvases: InputCanvasCapabilities;
  workflowHost(): CanvasWorkflowHost | null;
  /** Stored states of the other open workflows, used to recognize a duplicated workflow. */
  workflowPeers(): readonly unknown[];
  /** Record the active workflow's graph in its change tracker. */
  commitWorkflow(): void;
  /** Resolve once Comfy has finished loading the shown workflow. */
  workflowLoaded(): Promise<void>;
  /** Write what a loaded workflow takes up by itself in `graph`, as part of what Comfy loaded. */
  amendWorkflow: ComfyInputBindingPorts['amend'];
  /** Theme accent that input masks, and the prompt separators of their regions, rotate from. */
  accent(): string;
  /** Observe theme accent changes. */
  subscribeAccent(listener: () => void): () => void;
  notice: WorkflowSurfaceNotice;
  legacyHost(id?: string): CanvasMaskHost | null;
  graph(): ComfyGraph | null | undefined;
  /** Tell the person that something they asked for failed. */
  report(error: unknown): void;
  /** Keep the cause of a failure that the loader's own card states. */
  diagnose(error: unknown): void;
  readonly logger: Pick<Console, 'warn'>;
  /** Page allowance shared by decoded source previews. */
  readonly memory: MemoryBudgetRegistry;
}

/** Keep definition registration, execution preparation and view lifetime under explicit owners. */
export function createCanvasInputs(options: CanvasInputHostOptions): {
  loaders: ComfyInputLoaders;
  preparation: Pick<ComfyInputPreparation, 'prepare' | 'preparePrompt'>;
  masonry: MasonryInputHost;
  bindings: ComfyInputBindings;
  associations: ComfyInputAssociations;
  surfaces: WorkflowSurfaces;
  define(definitions: unknown): void;
  setup(): void;
  beforeConfigureGraph(): void;
  afterConfigureGraph(): void;
} {
  const { document, host, legacyHost, report, diagnose } = options;
  const loaders = new ComfyInputLoaders();
  const pool = new InputRasterTransforms(options.memory);
  const assets = new BrowserCanvasSourceAssets(pool, (input, init) => fetch(input, init));
  const capture = new CanvasSourceCapture(host, (canvasId, documentId) =>
    surfaces.provisioning.document(canvasId, documentId),
  );
  const retired = new AbortController();
  const rasters = new BrowserInputRasters(document, (input, init) => fetch(input, init));
  const maskEditing = new BrowserMaskEditing(pool);
  const previews = new CanvasSourcePreviews(capture, host, diagnose, {
    loaded: () => surfaces.workflow(),
    holds: (canvasId, workflow) => {
      if (!options.canvases.provisions(canvasId)) return true;
      const held = surfaces.provisioning.state;
      return held?.canvasId === canvasId && held.workflow === workflow;
    },
  });
  const legacy = new LegacyMaskMigration(legacyHost, assets);
  const defaults = new ComfyInputSourceDefaults(host, legacy, (id) =>
    options.canvases.provisions(id),
  );
  const bindings = new ComfyInputBindings(loaders, {
    host,
    canvases: options.canvases,
    refreshPreviews: (sources) => previews.refreshSources(sources),
    files: new BrowserInputPreviews(
      (source) => assets.stage(source),
      rasters,
      options.memory,
      retired.signal,
    ),
    maskEditing,
    legacy,
    // Only an answer tells whether a file exists; while ComfyUI is away its loader keeps loading.
    verifyFile: (file) =>
      untilDelivered(
        () => assets.verify(file),
        retired.signal,
        () => {},
      ),
    verifiedFile: (file) => assets.verified(file),
    loaded: options.workflowLoaded,
    amend: options.amendWorkflow,
    report: diagnose,
  });
  const associations = new ComfyInputAssociations(
    loaders,
    bindings,
    options.graph,
    report,
    options.logger,
  );
  const surfaces = createWorkflowSurfaces({
    document,
    associations,
    bindings,
    loaders,
    assets,
    graph: options.graph,
    workflowHost: options.workflowHost,
    workflowPeers: options.workflowPeers,
    commitWorkflow: options.commitWorkflow,
    accent: options.accent,
    subscribeAccent: options.subscribeAccent,
    notice: options.notice,
    report,
  });
  const masonry = new MasonryInputHost(
    document,
    loaders,
    previews,
    (file) => assets.file(file),
    report,
    bindings,
    associations,
    surfaces.cards,
  );
  // Previews of a workflow wait until the canvas holds its documents; capture them then.
  let held = surfaces.provisioning.state;
  const stopHeld = surfaces.provisioning.subscribe(() => {
    const next = surfaces.provisioning.state;
    if (next && (next.workflow !== held?.workflow || next.canvasId !== held.canvasId))
      previews.refresh(next.canvasId);
    held = next;
  });
  const canvasReady = (): void => {
    void surfaces.provisioning.refresh();
  };
  document.addEventListener('sugarcubes-canvas-ready', canvasReady);
  document.defaultView?.addEventListener(
    'pagehide',
    () => {
      document.removeEventListener('sugarcubes-canvas-ready', canvasReady);
      retired.abort();
      stopHeld();
      surfaces.dispose();
      associations.dispose();
      bindings.clear();
      maskEditing.dispose();
      pool.dispose();
    },
    { once: true },
  );
  const preparation = new ComfyInputPreparation(
    loaders,
    new InputSourcePreparation(capture, assets),
    defaults,
    new ComfyInputReturnPreparation(rasters, async () => {
      const source = host();
      if (!source) return null;
      const context = await capture.context(source.canvasId);
      return context.document ? { canvasId: source.canvasId, document: context.document } : null;
    }),
    new ComfyMaskInputPreparation(
      rasters,
      assets,
      new MaskInputPreparation(pool, maskEditing),
      () => associations.preparationPairs(),
    ),
    new PreparedInputPromptClient((input, init) => fetch(input, init)),
  );
  // The sources of the shown workflow, restored after Comfy loaded it. A run waits for them.
  let restored = Promise.resolve();
  return {
    loaders,
    preparation: {
      prepare: async (payload, submission) => {
        await restored;
        await surfaces.provisioning.assertGenerationReady();
        return await preparation.prepare(payload, submission);
      },
      preparePrompt: async (payload, submission) => {
        await restored;
        await surfaces.provisioning.assertGenerationReady();
        return await preparation.preparePrompt(payload, submission);
      },
    },
    masonry,
    bindings,
    associations,
    surfaces,
    define: (definitions) => {
      loaders.define(definitions);
      associations.definitionsChanged();
    },
    setup: () => {
      associations.start();
      masonry.setup();
      void surfaces.provisioning.refresh();
    },
    beforeConfigureGraph: () => {
      masonry.beforeConfigureGraph();
      associations.beforeConfigureGraph();
      bindings.clear();
    },
    afterConfigureGraph: () => {
      previews.workflowChanged();
      associations.start();
      void surfaces.provisioning.refresh();
      restored = bindings.ready();
    },
  };
}
