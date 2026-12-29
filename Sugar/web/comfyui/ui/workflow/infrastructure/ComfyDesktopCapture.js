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
/** Capture an admitted portable checkpoint from the current Comfy document and result owners. */
import { utf8Bytes } from '../../core/embedded/SessionRuntime.js';
import { readComfyWorkflowInputState } from '../../input_canvas/infrastructure/ComfyWorkflowInputState.js';
import { DesktopSessionRefusal, } from '../domain/DesktopSession.js';
const WORKSPACE_GRAPH_BYTES = 128 * 1024 * 1024;
/** Keep checkpoint inventory and bounded DTO admission together; this owner never changes workflow state. */
export class ComfyDesktopCapture {
    options;
    /** Each workflow's last durable entry: the finals already kept, and the fallback if its live capture fails. */
    #kept = new Map();
    #candidate = null;
    #retry = new Map();
    constructor(options) {
        this.options = options;
    }
    /** Only native acknowledgement makes a locally produced entry a recovery source. */
    acknowledge(id, revision) {
        const candidate = this.#candidate;
        if (candidate?.id !== id || candidate.revision !== revision)
            return;
        this.restore(candidate);
        this.#candidate = null;
    }
    /** Seed fallback entries from a checkpoint the host supplied for successful restoration. */
    restore(checkpoint) {
        this.#kept.clear();
        for (const entry of checkpoint.entries)
            this.#kept.set(entry.id, entry);
    }
    /** Freeze all semantic owners before awaiting receipts; the client refuses any later observation fence. */
    async capture(id, revision, cancellation) {
        try {
            return await this.#capture(id, revision, cancellation);
        }
        catch (error) {
            if (!(error instanceof DesktopSessionRefusal && error.code === 'stale'))
                this.#retry.clear();
            throw error;
        }
    }
    async #capture(id, revision, cancellation) {
        const fence = this.options.bindings.fence();
        const versions = await this.options.versions();
        this.options.assertCurrent(cancellation);
        const snapshot = this.options.execution.sessions.read();
        if (this.options.bindings.fence().revision !== fence.revision)
            throw new DesktopSessionRefusal('stale', 'The workspace changed while reading producer versions.');
        const bindings = new Map(fence.bindings.map((binding) => [binding.runtimeSession, binding]));
        for (const session of this.#retry.keys())
            if (!bindings.has(session))
                this.#retry.delete(session);
        const capturedAt = this.options.now();
        const route = this.options.settingsRoute?.read() ?? 'workflow';
        let plannedBytes = 0;
        const plans = snapshot.open.map((context) => {
            const binding = bindings.get(context.sessionId);
            if (!binding)
                throw new DesktopSessionRefusal('stale', 'The open workflow inventory changed.');
            try {
                const retry = this.#retry.get(binding.runtimeSession);
                const current = retry && sameOccurrenceRevision(retry.binding, binding);
                const plan = current
                    ? { bytes: documentBytes(retry.entry.document), realize: async () => retry.entry }
                    : this.#planEntry(context, binding);
                plannedBytes += plan.bytes;
                if (plannedBytes > WORKSPACE_GRAPH_BYTES)
                    throw new DesktopSessionRefusal('too-large', 'Desktop workspace exceeds checkpoint admission.');
                return { binding, realize: plan.realize };
            }
            catch (error) {
                if (error instanceof DesktopSessionRefusal && error.code === 'too-large')
                    throw error;
                const reason = error instanceof Error
                    ? error
                    : new Error('Could not capture this workflow.', { cause: error });
                return { binding, realize: () => Promise.reject(reason) };
            }
        });
        const entries = [];
        let total = 0;
        for (const { binding, realize } of plans) {
            this.options.assertCurrent(cancellation);
            let entry;
            try {
                entry = await realize(cancellation);
                this.#retry.set(binding.runtimeSession, { binding, entry });
            }
            catch (error) {
                if (this.options.bindings.fence().revision !== fence.revision)
                    throw new DesktopSessionRefusal('stale', 'The workspace changed during checkpoint capture.');
                if (cancellation.cancelled() ||
                    (error instanceof DesktopSessionRefusal &&
                        (error.code === 'too-large' || error.code === 'stale')))
                    throw error;
                const kept = this.#kept.get(binding.entryId);
                if (!kept)
                    throw error;
                entry = kept;
                console.warn('SugarCubes kept a workflow at its last saved state.', {
                    entry: binding.entryId,
                    error,
                });
            }
            total += documentBytes(entry.document);
            if (total > WORKSPACE_GRAPH_BYTES)
                throw new DesktopSessionRefusal('too-large', 'Desktop workspace exceeds checkpoint admission.');
            entries.push(entry);
            if (this.options.bindings.fence().revision !== fence.revision)
                throw new DesktopSessionRefusal('stale', 'The workspace changed during checkpoint capture.');
        }
        const assets = new Map();
        for (const output of entries.flatMap((entry) => entry.outputs)) {
            if (output.assetDigest === null)
                continue;
            const known = this.options.assets.get(output.assetDigest);
            const asset = output.file.storage === 'temp' ? requestedTemporaryAsset(output) : known;
            if (!asset)
                throw new DesktopSessionRefusal('identity-mismatch', 'Retained final asset descriptor is unavailable.');
            const previous = assets.get(asset.digest) ?? known;
            if (asset.digest !== output.digest ||
                asset.bytes !== output.bytes ||
                asset.media !== output.media ||
                (previous &&
                    (previous.bytes !== asset.bytes ||
                        previous.extension !== asset.extension ||
                        previous.media !== asset.media)))
                throw new DesktopSessionRefusal('identity-mismatch', 'Final asset receipts disagree about their encoded identity.');
            assets.set(asset.digest, asset);
        }
        const checkpoint = Object.freeze({
            version: 2,
            id,
            revision,
            previousId: this.options.previousId(),
            capturedAt,
            scope: this.options.scope,
            producer: 'SugarCubes desktop frontend',
            frontend: versions.frontend,
            sugarcubes: versions.sugarcubes,
            entries: Object.freeze(entries),
            activeEntry: snapshot.active
                ? (bindings.get(snapshot.active.sessionId)?.entryId ?? null)
                : null,
            route,
            placement: null,
            assets: Object.freeze([...assets.values()]),
        });
        this.#candidate = checkpoint;
        this.#retry.clear();
        return checkpoint;
    }
    /** Sample each owner synchronously; resolving byte receipts cannot change the entry's meaning. */
    #planEntry(context, binding) {
        const document = this.options.documents.capture(context, binding.graphRevision);
        const result = this.options.execution.results.read(context.sessionId);
        const preferences = this.options.presentation.capture(context.sessionId);
        if (!result || !preferences)
            throw new DesktopSessionRefusal('stale', 'Desktop workflow owner was retired.');
        const input = this.options.input.get(binding.entryId) ?? null;
        const scroll = this.options.presentation.captureScroll(context.sessionId);
        const submissions = this.options.submissions.read(binding.entryId);
        const receipts = this.options.outputs.prepare(binding, this.options.scope.backend, result, this.#kept.get(binding.entryId)?.outputs ?? []);
        const route = readComfyWorkflowInputState(JSON.parse(document.graphJson))?.route ?? 'output';
        const view = this.options.canvas.capture(context, binding, this.options.identities, preferences, route);
        const sources = this.options.identities.inventory(binding.entryId);
        return {
            bytes: documentBytes(document),
            realize: async (cancellation) => {
                const outputs = await receipts(cancellation);
                this.options.assertCurrent(cancellation);
                return Object.freeze({
                    id: binding.entryId,
                    document,
                    input,
                    view: Object.freeze({ ...view(outputs), scroll }),
                    sourceRevision: binding.sourceRevision,
                    navigationRevision: binding.navigationRevision,
                    sources,
                    outputs,
                    submissions,
                });
            },
        };
    }
}
/** A retry can reuse a peer only when the host-observed revisions still describe its capture. */
function sameOccurrenceRevision(before, after) {
    return (before.entryId === after.entryId &&
        before.generation === after.generation &&
        before.graphRevision === after.graphRevision &&
        before.sourceRevision === after.sourceRevision &&
        before.navigationRevision === after.navigationRevision);
}
const sizes = new WeakMap();
/** Account for both graph snapshots, including a retained fallback entry. */
function documentBytes(document) {
    const known = sizes.get(document);
    if (known !== undefined)
        return known;
    const bytes = utf8Bytes(document.graphJson) + utf8Bytes(document.baselineGraphJson ?? '');
    if (Object.isFrozen(document))
        sizes.set(document, bytes);
    return bytes;
}
/** Describe exact temporary bytes the native publisher must verify and retain before durable acknowledgement. */
function requestedTemporaryAsset(output) {
    const extensions = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/webp': 'webp',
        'image/gif': 'gif',
        'video/mp4': 'mp4',
        'video/webm': 'webm',
    };
    const extension = Object.hasOwn(extensions, output.mime) ? extensions[output.mime] : undefined;
    if (!extension)
        throw new DesktopSessionRefusal('unavailable', 'Temporary final format cannot be retained.');
    return Object.freeze({
        version: 1,
        digest: output.digest,
        bytes: output.bytes,
        extension,
        media: output.media,
    });
}
