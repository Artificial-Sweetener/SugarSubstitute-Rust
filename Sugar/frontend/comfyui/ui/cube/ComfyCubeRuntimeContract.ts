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
/** Declare what the Cube runtime needs from its host page and what it offers to features. */
import type { UnknownRecord } from '../types/common.js';
import type { ComfyCubeAuthoringAdapter } from './ComfyCubeAuthoringAdapter.js';
import type { CubePlacementService } from './CubePlacementService.js';
import type { CubeConstructionService } from './CubeConstructionService.js';
import type { CubeSubgraphRegistrationResult } from './CubeSubgraphRegistrar.js';
import type { ImportPayload } from '../import/PlacementPayload.js';
import type { LegacyCubeMigrationResult } from './migration/LegacyCubeMigrationCoordinator.js';
import type { LegacyCubeMigrationBatch } from './migration/LegacyCubeWorkflowExtractor.js';
import type { NativeNodeCardRenderer } from '../surface/NativeNodeCardRenderer.js';
import type { CubePreviewLink } from '../surface/ComfyCubePreviewCatalog.js';
import type { WorkflowOutputSet } from '../execution/domain/WorkflowOutput.js';
import type {
  CubeEditorMetadataHud,
  CubeEditorMetadataHudActions,
} from '../surface/CubeEditorMetadataHud.js';
import type { CubeNodeCatalog } from './node/CubeNodeCatalog.js';
import type { CubeChainService } from './chain/CubeChainService.js';
import type {
  ProximityEndpointSource,
  ProximityMatch,
  ProximityMatchSink,
} from '../overlays/proximity/ProximityModel.js';
import type { ComfyCubePlacementRuntime } from './placement/ComfyCubePlacementRuntime.js';
import type { NativeSubgraphBoundaryResolver } from './graph/NativeSubgraphBoundaryResolver.js';
import type {
  CubeFaceActionAnchor,
  CubeFaceChromeMetadata,
} from '../surface/CubeFaceChromeActions.js';
import type { CanvasGraphChangeSource } from '../surface/ComfyCanvasGraphChangeAdapter.js';
import type { CanvasRevealTarget } from '../output_canvas/domain/CanvasReveal.js';
import type { CubeEditorContextResolver } from '../surface/CubeEditorContextResolver.js';
import type { CubeFaceCardStateService } from '../surface/CubeFaceCardStateService.js';
import type { CubeVersionAvailabilityService } from './version/CubeVersionAvailabilityService.js';
import type { ComfyCubeRuntimeCaches } from './ComfyCubeRuntimeCaches.js';
import type { CubeVersionSwitchService } from './version/CubeVersionSwitchService.js';
import type { CubeIdentitySource } from './CubeIdentityPresentation.js';
import type { CubeInstanceActions } from './stack/CubeInstanceActions.js';
import type { CubeWorkflowNodePackMetadata } from './node/CubeWorkflowNodePackMetadata.js';

/** The host capabilities and page services one Cube runtime is composed from. */
export interface ComfyCubeRuntimeOptions {
  app: unknown;
  api: unknown;
  /** The proximity links the graph shows now, from the one proximity matcher. */
  proximityMatches(): readonly ProximityMatch[];
  /** Whether proximity requires exact port types rather than Comfy's looser rule. */
  isProximityStrict(): boolean;
  reconcileCubeMembership(): void;
  liteGraph: unknown;
  document: Document;
  logger: Pick<Console, 'debug' | 'error' | 'warn'>;
  getPreviewLinks?(): readonly CubePreviewLink[];
  getWorkflowOutput(executionPath: string): WorkflowOutputSet | null;
  getWorkflowPreview(executionPath: string): readonly string[];
  boundaryResolver: NativeSubgraphBoundaryResolver;
  subscribePreviewChanges?(listener: () => void): () => void;
  revealImage?(target: CanvasRevealTarget): Promise<boolean>;
  onBoundaryGeometryChange?(): void;
  editorMetadata?: CubeEditorMetadataHudActions;
  feedback?: { push?(severity: string, summary: string, detail?: string): unknown } | null;
  resolveIdentitySource?(metadata: UnknownRecord): CubeIdentitySource | null;
  presentationChanges?: { subscribe(listener: () => void): () => void };
  nodePackMetadata: CubeWorkflowNodePackMetadata;
  /** Page-lifetime caches the runtime borrows; it never disposes them. */
  caches: ComfyCubeRuntimeCaches;
  openAddCubeMenu?(metadata: CubeFaceChromeMetadata, anchor: CubeFaceActionAnchor): void;
}

/** The graph-bound Cube services features use while one root graph is current. */
export interface ComfyCubeRuntime {
  /** The root graph this runtime was built for. */
  rootGraph: object;
  construction: CubeConstructionService;
  placement: CubePlacementService;
  authoring: ComfyCubeAuthoringAdapter;
  nodes: CubeNodeCatalog;
  chain: CubeChainService;
  instanceActions: CubeInstanceActions;
  cardState: CubeFaceCardStateService;
  graphChanges: CanvasGraphChangeSource;
  versionAvailability: CubeVersionAvailabilityService;
  versionSwitch: CubeVersionSwitchService;
  graphScope: ComfyCubePlacementRuntime['graphScope'];
  graphInventory: ComfyCubePlacementRuntime['graphInventory'];
  hostPlacementGuard: ComfyCubePlacementRuntime['hostPlacementGuard'];
  contexts: CubeEditorContextResolver;
  metadataHud: CubeEditorMetadataHud | null;
  proximityEndpoints: ProximityEndpointSource;
  proximityPresentation: ProximityMatchSink;
  getNativeRenderer(): Promise<NativeNodeCardRenderer>;
  registerSubgraphs(payload: ImportPayload): CubeSubgraphRegistrationResult;
  discardSubgraphs(ids: readonly string[]): void;
  restoreLegacy(batch: LegacyCubeMigrationBatch | null): LegacyCubeMigrationResult;
  detectLegacyBlueprints(): number;
  dispose(): void;
}
