import { ComfyPromptQueueBridge } from '../../execution/infrastructure/ComfyPromptQueueBridge.js';
import { ComfyDirectPromptTransport } from '../../execution/infrastructure/ComfyDirectPromptTransport.js';
import { CubePromptPipeline } from './CubePromptPipeline.js';
import { CubeOutputPromptAdapter } from './CubeOutputPromptAdapter.js';
import { createCubeDirectExecution } from './CubeDirectExecutionService.js';
/** Preserve existing execution sequencing while adding a common relation boundary for both queue paths. */
export function createCubeHostExecution(options) {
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
        api: options.api,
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
