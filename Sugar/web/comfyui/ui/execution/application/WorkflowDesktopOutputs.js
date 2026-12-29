import { DesktopSessionRefusal, } from '../../workflow/domain/DesktopSession.js';
/** Include previous visible results during scene handoff as well as the new group's finals. */
function retainedSets(result) {
    return [...result.outputs, ...(result.scenes?.scenes.flatMap((scene) => scene.outputs) ?? [])];
}
/** Materialize only references and facts; byte ownership stays with the artifact adapter. */
export class WorkflowDesktopOutputs {
    identities;
    submissions;
    artifacts;
    #snapshotSources = new WeakMap();
    /** Finals already reported as left out, so repeated captures stay quiet about them. */
    #leftOut = new WeakSet();
    constructor(identities, submissions, artifacts) {
        this.identities = identities;
        this.submissions = submissions;
        this.artifacts = artifacts;
    }
    /** Retain only current graph sources, visible/scene finals and accepted pending/current associations. */
    retain(binding, result, outstandingPrompts) {
        const sets = retainedSets(result);
        const items = sets.flatMap((output) => output.items);
        const prompts = new Set(outstandingPrompts);
        for (const item of items)
            if (item.provenance.promptId)
                prompts.add(item.provenance.promptId.slice('prompt:'.length));
        const accepted = this.submissions.read(binding.entryId);
        const latest = accepted.at(-1);
        if (latest)
            prompts.add(latest.promptId);
        const group = result.scenes
            ? this.identities.scene(binding.entryId, result.scenes.id, null)
            : latest?.scene?.groupId;
        if (group)
            for (const submission of accepted)
                if (submission.scene?.groupId === group)
                    prompts.add(submission.promptId);
        this.submissions.retain(binding.entryId, prompts);
        const retained = this.submissions.read(binding.entryId);
        const sources = new Set(this.identities
            .inventory(binding.entryId)
            .filter((source) => source.graphRevision === binding.graphRevision)
            .map((source) => source.id));
        for (const set of sets)
            if (set.provenance.kind === 'workflow-snapshot') {
                let source = this.#snapshotSources.get(set);
                if (!source) {
                    source = this.identities.sources(binding, [set.source])[0];
                    if (source)
                        this.#snapshotSources.set(set, source);
                }
                if (source)
                    sources.add(source.id);
            }
        const runs = new Set(retained.map((submission) => submission.runId));
        const outputs = new Set();
        const scenes = new Set();
        for (const submission of retained) {
            for (const source of submission.sources)
                sources.add(source.id);
            if (submission.scene) {
                scenes.add(submission.scene.groupId);
                scenes.add(submission.scene.sceneId);
            }
        }
        for (const item of items) {
            outputs.add(this.identities.output(binding.entryId, item.id));
            const artifact = item.artifact?.output;
            if (artifact) {
                sources.add(artifact.sourceId);
                runs.add(artifact.runId);
                if (artifact.scene) {
                    scenes.add(artifact.scene.groupId);
                    scenes.add(artifact.scene.sceneId);
                }
            }
            else if (item.provenance.kind === 'workflow-snapshot')
                runs.add(this.identities.run(binding.entryId, `snapshot:${item.provenance.snapshotId}`));
        }
        if (result.scenes) {
            scenes.add(this.identities.scene(binding.entryId, result.scenes.id, null));
            for (const scene of result.scenes.scenes)
                scenes.add(this.identities.scene(binding.entryId, result.scenes.id, scene.key));
        }
        this.identities.retainMembership(binding.entryId, sources, runs, outputs, scenes);
    }
    /**
     * Capture every retained final once, including scene finals outside the currently selected scene.
     *
     * `durable` holds the finals of this workflow's last durable checkpoint: they are finished, and
     * the host keeps what it needs of them, so ComfyUI is asked only about the others. A final it
     * cannot confirm is left out until a later capture; it never holds back the workflow itself.
     */
    prepare(binding, backend, result, durable) {
        const recorded = new Map(durable.map((output) => [output.id, output]));
        const retained = new Map();
        for (const set of retainedSets(result))
            for (const [listIndex, item] of set.items.entries())
                retained.set(item.id, { item, set, listIndex });
        const planned = Array.from(retained.values(), ({ item, set, listIndex }) => {
            if (item.artifact) {
                if (item.artifact.output.entryId !== binding.entryId)
                    throw new DesktopSessionRefusal('identity-mismatch', 'Retained final belongs to another workflow occurrence.');
                return { kind: 'retained', output: item.artifact.output };
            }
            const provenance = item.provenance;
            const prompt = provenance.promptId?.slice('prompt:'.length) ?? null;
            // A previous group's final stays visible until its replacement delivers an image.
            const accepted = prompt ? this.submissions.accepted(binding.entryId, prompt) : null;
            const capturedSource = prompt
                ? accepted?.sources.find((source) => source.executionPath === provenance.executionPath)
                : (this.#snapshotSources.get(set) ?? this.identities.sources(binding, [set.source])[0]);
            if (!capturedSource)
                throw new DesktopSessionRefusal('identity-mismatch', 'Final output has no accepted immutable source association.');
            return {
                kind: 'live',
                item,
                scene: accepted?.scene ?? null,
                runOrder: accepted?.runOrder ?? provenance.runOrder,
                listIndex,
                prompt,
                id: this.identities.output(binding.entryId, item.id),
                runId: accepted?.runId ??
                    this.identities.run(binding.entryId, `snapshot:${provenance.kind === 'workflow-snapshot' ? provenance.snapshotId : item.id}`),
                sourceId: capturedSource.id,
            };
        });
        return async (cancellation) => {
            const outputs = [];
            for (const plannedItem of planned) {
                assertCurrent(cancellation);
                if (plannedItem.kind === 'retained') {
                    outputs.push(plannedItem.output);
                    continue;
                }
                const { item, scene, listIndex, prompt, id, runId, sourceId } = plannedItem;
                const receipt = recorded.get(id) ?? (await this.#confirm(item, cancellation));
                if (!receipt)
                    continue;
                outputs.push(Object.freeze({
                    id,
                    entryId: binding.entryId,
                    backend,
                    promptId: prompt,
                    runId,
                    runOrder: plannedItem.runOrder,
                    sourceId,
                    scene,
                    listIndex,
                    batchIndex: item.batchIndex,
                    imageIndex: listIndex,
                    file: Object.freeze({ ...receipt.file }),
                    assetDigest: receipt.file.storage === 'temp' ? receipt.digest : null,
                    digest: receipt.digest,
                    bytes: receipt.bytes,
                    width: receipt.width,
                    height: receipt.height,
                    media: receipt.media,
                    mime: receipt.mime,
                    metadataEmbedded: receipt.metadataEmbedded,
                }));
            }
            return Object.freeze(outputs);
        };
    }
    /** Ask ComfyUI what a final's file holds; null when it is gone or ComfyUI does not answer. */
    async #confirm(item, cancellation) {
        let reason;
        try {
            const resolved = await this.artifacts.receipt(item.file, cancellation);
            assertCurrent(cancellation);
            if (resolved.available)
                return resolved.receipt;
            reason = resolved.code;
        }
        catch (error) {
            assertCurrent(cancellation);
            reason = error;
        }
        if (!this.#leftOut.has(item)) {
            this.#leftOut.add(item);
            console.warn('SugarCubes saves a workflow without a picture ComfyUI could not confirm.', {
                file: item.file.filename,
                reason,
            });
        }
        return null;
    }
}
/** Retire external work before any new checkpoint or runtime mutation. */
function assertCurrent(cancellation) {
    if (cancellation.cancelled())
        throw new DesktopSessionRefusal('cancelled', 'Desktop artifact operation was cancelled.');
}
