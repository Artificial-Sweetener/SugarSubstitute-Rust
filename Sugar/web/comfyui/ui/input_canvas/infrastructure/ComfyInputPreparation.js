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
/** Adapt outgoing workflows to the single shared full-resolution source capture use case. */
import { preparedSourceFile, } from '../application/InputSourcePreparation.js';
import { inputWorkflowProjection } from './InputWorkflowProjection.js';
import { isRecord } from '../../types/common.js';
/**
 * Prepare detached execution inputs and immutable return placement for both queue routes.
 *
 * The scenes of one submission read the same images and masks. Each distinct set is captured and
 * uploaded once for all of them, so every scene runs on the pixels of the moment it was pressed.
 */
export class ComfyInputPreparation {
    loaders;
    sources;
    defaults;
    returns;
    maskInputs;
    promptInputs;
    #submissions = new WeakMap();
    /** Share the exact catalog and capture owner used by masonry bindings. */
    constructor(loaders, sources, defaults, returns, maskInputs, promptInputs) {
        this.loaders = loaders;
        this.sources = sources;
        this.defaults = defaults;
        this.returns = returns;
        this.maskInputs = maskInputs;
        this.promptInputs = promptInputs;
    }
    /** Prepare a prompt ComfyUI runs as it stands: every replacement is applied to it. */
    async preparePrompt(payload, submission = {}) {
        const { preparedInputs, ...run } = await this.prepare(payload, submission);
        if (!preparedInputs || !isRecord(run.payload))
            return run;
        const output = await this.promptInputs.prepare(run.payload.output, preparedInputs);
        return { ...run, payload: { ...run.payload, output } };
    }
    /**
     * Write the captured files into a workflow and its prompt, and name the loader outputs to replace
     * where the run's own prompt is built. Entry identity, order and channel are pinned before any
     * asynchronous native capture or upload.
     */
    async prepare(payload, submission = {}) {
        const shared = this.#shared(submission);
        const projection = await inputWorkflowProjection(payload, this.loaders, (properties, loader, files) => this.defaults.resolve(properties, loader, files));
        if (!projection.targets.length)
            return { payload };
        const authored = JSON.stringify(projection.targets);
        const existing = shared.prepared.get(authored);
        const preparing = existing ?? this.#capture(projection.targets, shared.pairs);
        if (!existing)
            shared.prepared.set(authored, preparing);
        const { sources, masks, canvas } = await preparing;
        for (const target of projection.targets)
            target.apply(target.binding.entries.map((entry) => {
                return (masks.sourceFiles.get(target.key) ?? preparedSourceFile(target.key, entry, sources));
            }));
        return {
            payload: projection.payload,
            ...(canvas ? { canvas } : {}),
            ...(masks.replacements.length ? { preparedInputs: masks.replacements } : {}),
        };
    }
    /** Read the loader pairs at the submission's first prompt and keep them for the rest. */
    #shared(submission) {
        const existing = this.#submissions.get(submission);
        if (existing)
            return existing;
        const shared = { pairs: this.maskInputs.pairs(), prepared: new Map() };
        this.#submissions.set(submission, shared);
        return shared;
    }
    /** Capture and upload what the targets' sources hold now. */
    async #capture(targets, pairs) {
        const entries = targets.flatMap((target) => target.binding.entries.flatMap((entry) => entry.source.kind === 'canvas'
            ? [
                {
                    key: JSON.stringify([target.key, entry.id]),
                    source: entry.source,
                    representation: target.loader.kind === 'image' ? 'image' : 'raw',
                },
            ]
            : []));
        const ports = this.loaders.assetPorts();
        const origin = await this.returns.origin(targets);
        const sources = await this.sources.prepare(entries);
        const masks = await this.maskInputs.prepare(targets, sources, pairs, ports, origin?.document ?? null);
        const canvas = await this.returns.prepare(targets, sources, ports, origin, masks.returnInputs);
        return { sources, masks, canvas };
    }
}
