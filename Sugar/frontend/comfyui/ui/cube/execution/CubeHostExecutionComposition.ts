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
/** Compose the sole Comfy queue and output-event integration without expanding host registration. */
import type { ComfyGraph } from '../../types/graph.js';
import type { CubeNode } from '../node/ComfyCubeNodeFactory.js';
import type { NativeSubgraphBoundaryResolver } from '../graph/NativeSubgraphBoundaryResolver.js';
import { ComfyPromptQueueBridge } from '../../execution/infrastructure/ComfyPromptQueueBridge.js';
import { ComfyDirectPromptTransport } from '../../execution/infrastructure/ComfyDirectPromptTransport.js';
import type { ComfyPromptQueueApi } from '../../execution/infrastructure/ComfyPromptQueueBridge.js';
import type { ComfyQueuePresses } from '../../execution/infrastructure/ComfyQueuePresses.js';
import type { PromptQueueObserver } from '../../execution/infrastructure/ObservedPrompt.js';
import { CubePromptPipeline } from './CubePromptPipeline.js';
import { CubeOutputPromptAdapter } from './CubeOutputPromptAdapter.js';
import { createCubeDirectExecution } from './CubeDirectExecutionService.js';
import type { CubeStackView } from '../chain/CubeStackView.js';
import type { WorkflowPromptPreparation } from '../../execution/domain/WorkflowPreparation.js';

export interface CubeHostExecutionOptions {
  api: unknown;
  /** The execution runtime: its presses, queue observer, prompt scenes and wildcard resolution. */
  execution: {
    readonly presses: ComfyQueuePresses;
    readonly submissionObserver: PromptQueueObserver;
    readonly scenes: CubeHostScenePrompts;
    readonly wildcards: CubeHostWildcardPrompts;
  };
  logger: Pick<Console, 'debug' | 'warn' | 'error'>;
  boundaryResolver: NativeSubgraphBoundaryResolver;
  getGraph(): ComfyGraph | null | undefined;
  getCubes(): readonly CubeNode[];
  getStack(): CubeStackView | null;
  applyProximity(payload: unknown): unknown;
  /** Prepare relation values; every prompt of one submission shares one seed advance. */
  prepareRelations(payload: unknown, submission?: object): unknown;
  preflight(): void;
  /** Prepare input images; every prompt of one submission shares the pixels captured for it. */
  prepareCanvasInputs?(payload: unknown, submission?: object): Promise<WorkflowPromptPreparation>;
}

/** Expand prompt scenes and give directly executed workflows their scene's prompt texts. */
export interface CubeHostScenePrompts {
  expand(payload: unknown): readonly unknown[] | null;
  workflow(payload: unknown, workflow: unknown): unknown;
}

/** Resolve the wildcards of a queued prompt and of a workflow sent to run directly. */
export interface CubeHostWildcardPrompts {
  prompt(payload: unknown): Promise<unknown>;
  workflow(payload: unknown, workflow: unknown): Promise<unknown>;
}
export interface CubeHostExecution {
  readonly queue: ComfyPromptQueueBridge;
  prepareAnalysisPrompt(payload: unknown): Promise<unknown>;
}

/** Preserve existing execution sequencing while adding a common relation boundary for both queue paths. */
export function createCubeHostExecution(options: CubeHostExecutionOptions): CubeHostExecution {
  const scenes = options.execution.scenes;
  const wildcards = options.execution.wildcards;
  const outputAdapter = new CubeOutputPromptAdapter({
    getCubes: options.getCubes,
    boundaryResolver: options.boundaryResolver,
  });
  const pipeline = new CubePromptPipeline({
    applyProximity: options.applyProximity,
    adaptCubeOutputs: (payload) => outputAdapter.apply(payload),
  });
  const direct = createCubeDirectExecution({
    api: options.api,
    logger: options.logger,
    getGraph: options.getGraph,
    getStack: options.getStack,
    ...(options.prepareCanvasInputs ? { prepareInputs: options.prepareCanvasInputs } : {}),
    sceneWorkflow: (payload, workflow) => scenes.workflow(payload, workflow),
    resolveWorkflow: (payload, workflow) => wildcards.workflow(payload, workflow),
  });
  const transport = new ComfyDirectPromptTransport({ api: options.api });
  const queue = new ComfyPromptQueueBridge({
    api: options.api as ComfyPromptQueueApi,
    presses: options.execution.presses,
    observer: options.execution.submissionObserver,
    preflight: options.preflight,
    expand: (payload) => scenes.expand(payload),
    prepare: options.prepareRelations,
    transform: async (payload, submission) => {
      // Scenes are already materialized, so each scene's own text is what gets resolved.
      const candidate = await wildcards.prompt(await pipeline.transform(payload));
      return options.prepareCanvasInputs
        ? await options.prepareCanvasInputs(candidate, submission)
        : { payload: candidate };
    },
    captureDirect: async (payload, queueOptions, submission) => {
      const run = await direct.capture(payload, queueOptions, submission);
      return {
        preparation: run.preparation,
        send: (position, submit) => transport.queue(payload, () => run.send(position), submit),
      };
    },
    shouldExecuteDirect: (payload) => direct.owns(payload),
  });
  return {
    queue,
    prepareAnalysisPrompt: async (payload) => {
      options.preflight();
      return await pipeline.transform(options.prepareRelations(payload));
    },
  };
}
