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
/** Describe a lightweight workflow inspection catalog without allocating image resources. */

import type {
  WorkflowOutputItem,
  WorkflowOutputSource,
} from '../../execution/domain/WorkflowOutput.js';
import type { WorkflowPreview } from '../../execution/domain/WorkflowPreview.js';
import type {
  WorkflowResultSession,
  WorkflowSceneResult,
} from '../../execution/domain/WorkflowResultSession.js';
import type { CanvasSceneSummary, CanvasSourceSummary } from './CanvasViewPort.js';
import type { CanvasSessionId } from './CanvasIdentity.js';

/** The largest overview drawn as one complete viewport-sized grid. */
export const CANVAS_OVERVIEW_VISIBLE_LIMIT = 32;

export interface CanvasCatalogEntry {
  readonly source: WorkflowOutputSource;
  readonly summary: CanvasSourceSummary;
  readonly items: readonly WorkflowOutputItem[];
  readonly preview: WorkflowPreview | null;
  /** The scene this entry represents in the every-scene overview. */
  readonly scene?: string;
  readonly sceneEmptyReason?: Exclude<WorkflowSceneResult['emptyReason'], 'unqueued'>;
}

export interface CanvasCatalogSnapshot {
  readonly sessionId: CanvasSessionId;
  readonly generation: number;
  readonly sources: readonly WorkflowOutputSource[];
  readonly entries: readonly CanvasCatalogEntry[];
  readonly result: WorkflowResultSession;
  /** Scenes of the current scene run when it has several; absent otherwise. */
  readonly scenes?: readonly CanvasSceneSummary[];
  /** Whether the entries are the every-scene overview, one representative per scene. */
  readonly sceneOverview?: boolean;
}
