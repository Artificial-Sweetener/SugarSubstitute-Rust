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
import { ComfyApiRequests } from '../../core/ComfyApiRequests.js';
import { requireSerialComfyQueue } from '../../core/ComfySystemStats.js';
import type { ComfyGraph } from '../../types/graph.js';
import type { CubeNode } from '../node/ComfyCubeNodeFactory.js';
import type { NativeSubgraphBoundaryResolver } from '../graph/NativeSubgraphBoundaryResolver.js';
import { ComfyPromptQueueBridge } from '../../execution/infrastructure/ComfyPromptQueueBridge.js';
import { ComfyPromptTransport } from '../../execution/infrastructure/ComfyPromptTransport.js';
import type { ComfyPromptQueueApi } from '../../execution/infrastructure/ComfyPromptQueueBridge.js';
import type { ComfyQueuePresses } from '../../execution/infrastructure/ComfyQueuePresses.js';
import type { ComfySceneFailures } from '../../execution/infrastructure/ComfySceneFailures.js';
import type { PromptQueueObserver } from '../../execution/infrastructure/ObservedPrompt.js';
import { CubePromptPipeline } from './CubePromptPipeline.js';
import { CubeOutputPromptAdapter } from './CubeOutputPromptAdapter.js';
import { createCubeDirectExecution, type SettledCubeRun } from './CubeDirectExecutionService.js';
import type { CubeStackView } from '../chain/CubeStackView.js';
import type {
  WorkflowPromptPreparation,
  WorkflowExecutionRoute,
} from '../../execution/domain/WorkflowPreparation.js';

export interface CubeHostExecutionOptions {
  api: unknown;
  /** The execution runtime: its presses, queue observer, prompt scenes and wildcard resolution. */
  execution: {
    readonly presses: ComfyQueuePresses;
    readonly submissionObserver: PromptQueueObserver;
    readonly scenes: CubeHostScenePrompts;
    readonly sceneFailures: ComfySceneFailures;
    readonly wildcards: CubeHostWildcardPrompts;
  };
  logger: Pick<Console, 'debug' | 'warn' | 'error'>;
  boundaryResolver: NativeSubgraphBoundaryResolver;
  getGraph(): ComfyGraph | null | undefined;
  getCubes(): readonly CubeNode[];
  getStack(): CubeStackView | null;
  applyProximity(payload: unknown): unknown;
  /** Prepare relation values; every prompt of one submission shares one seed advance. */
  prepareRelations(payload: unknown, route: WorkflowExecutionRoute): unknown;
  preflight(): void;
  /** Prepare input images; every prompt of one submission shares the pixels captured for it. */
  readonly canvasInputs?: CubeHostCanvasInputs;
}

/** Prepare a prompt ComfyUI runs as it stands, or a Cube run whose replacements SugarCubes applies. */
export interface CubeHostCanvasInputs {
  preparePrompt(payload: unknown, submission?: object): Promise<WorkflowPromptPreparation>;
  prepare(payload: unknown, submission?: object): Promise<WorkflowPromptPreparation>;
}

/** Expand prompt scenes. */
export interface CubeHostScenePrompts {
  expand(payload: unknown, original: unknown): readonly unknown[] | null;
}

/** Resolve a queued prompt's wildcards, alone or together with the workflow of a Cube run. */
export interface CubeHostWildcardPrompts {
  prompt(payload: unknown): Promise<unknown>;
  cubeRun(payload: unknown, workflow: unknown): Promise<SettledCubeRun>;
}
export interface CubeHostExecution {
  readonly queue: ComfyPromptQueueBridge;
  prepareAnalysisPrompt(payload: unknown): Promise<unknown>;
}

/** Preserve existing execution sequencing while adding a common relation boundary for both queue paths. */
export function createCubeHostExecution(options: CubeHostExecutionOptions): CubeHostExecution {
  const { scenes, sceneFailures } = options.execution;
  const api = new ComfyApiRequests(options.api);
  const wildcards = options.execution.wildcards;
  const canvasInputs = options.canvasInputs;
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
    ...(canvasInputs
      ? { prepareInputs: (run, submission) => canvasInputs.prepare(run, submission) }
      : {}),
    settleTexts: (payload, workflow) => wildcards.cubeRun(payload, workflow),
  });
  const transport = new ComfyPromptTransport({
    api: options.api,
    sending: (payload, id) => sceneFailures.sending(payload, id),
  });
  const queue = new ComfyPromptQueueBridge({
    api: options.api as ComfyPromptQueueApi,
    presses: options.execution.presses,
    observer: options.execution.submissionObserver,
    preflight: options.preflight,
    expand: (payload, original) => {
      const prompts = scenes.expand(payload, original);
      if (prompts) sceneFailures.planned(prompts);
      return prompts;
    },
    checkScenes: () => requireSerialComfyQueue((path) => api.timedJson(path)),
    sceneFailure: (failure) => sceneFailures.submissionFailed(failure),
    prepare: options.prepareRelations,
    submitScene: (payload, submit) => transport.nativeScene(payload, submit),
    transform: async (payload, submission) => {
      // Scenes are already materialized, so each scene's own text is what gets resolved.
      const candidate = await wildcards.prompt(pipeline.transform(payload));
      return canvasInputs
        ? await canvasInputs.preparePrompt(candidate, submission)
        : { payload: candidate };
    },
    captureDirect: async (payload, queueOptions, submission) => {
      const run = await direct.capture(payload, queueOptions, submission);
      return {
        preparation: run.preparation,
        send: (position, submit) =>
          transport.queue(payload, (id) => run.send(position, id), submit),
      };
    },
    shouldExecuteDirect: (payload) => direct.owns(payload),
  });
  return {
    queue,
    prepareAnalysisPrompt: async (payload) => {
      options.preflight();
      return pipeline.transform(options.prepareRelations(payload, 'native'));
    },
  };
}
