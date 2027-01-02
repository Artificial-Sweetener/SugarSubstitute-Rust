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
/** Hand an existing view's selected result to a negotiated native surface. */
import { NativeCanvasVisibility, } from './NativeCanvasVisibility.js';
import { sendNativeCanvasOperation, NativeCanvasRetirement, createNativeCanvasBinding, } from './NativeCanvasBinding.js';
import { NativeCanvasPreview } from './NativeCanvasPreview.js';
import { nativeCanvasDiagnostics } from './NativeCanvasDiagnostics.js';
import { NativeCanvasViewportIntent, viewportRejection } from './NativeCanvasViewportIntent.js';
import { nativeCanvasComparison } from './NativeCanvasCapabilities.js';
import { nativeMaterialGeometry, nativeMaterialReady } from './NativeCanvasMaterial.js';
import { nativeCanvasDesired, nativeCanvasNavigable, updateNativeCanvasDesired, nativeCanvasSelection, nativeCanvasWipe, } from './NativeCanvasDesired.js';
import { NATIVE_CANVAS_PRESENTATION_FAILURE, NATIVE_CANVAS_RESULT_FAILURE, NativeCanvasBusyRetry, nativeCanvasFailureStatus, } from './NativeCanvasStatus.js';
/** Keep one in-flight operation and coalesce newer view or geometry changes. */
export class NativeCanvasPresentation {
    options;
    #binding = null;
    #viewport = null;
    #desired = null;
    #running = false;
    #dirty = false;
    #visibility;
    #disposed = false;
    #retirement = new NativeCanvasRetirement();
    #preview = null;
    #busy = new NativeCanvasBusyRetry();
    /** Bind native presentation to the existing qualified view address. */
    constructor(options) {
        this.options = options;
        this.#visibility = new NativeCanvasVisibility(options);
    }
    /** Permit translucent chrome only over the current shown frame and its exact geometry ACK. */
    backdropReady(geometry) {
        const binding = this.#binding && this.#owns(this.#binding) ? this.#binding : null;
        return nativeMaterialReady(binding, this.#visibility.visible, geometry);
    }
    /**
     * Reconcile only the selection, comparison, overview and geometry chosen by the view owners.
     * A divider-only comparison change keeps the presented pair and its camera; the newest
     * divider follows any in-flight placement rather than cancelling it. Overview layout changes
     * likewise follow the overview request in flight. A geometry-only change of shown content keeps
     * the surface shown with its status unchanged; only content without committed pixels loads.
     */
    update(geometry, item, preview = null, comparison = null, overview = null) {
        if (this.#disposed)
            return;
        if (this.#binding)
            this.#binding.viewportRecovery = null;
        const preparing = this.options.acceptsPreparation();
        const host = this.options.accepts() || preparing ? this.options.host() : null;
        if (host !== (this.#binding?.host ?? null)) {
            void this.#retire();
            if (host) {
                this.#binding = createNativeCanvasBinding(host);
                const binding = this.#binding;
                this.#preview = new NativeCanvasPreview({
                    context: this.options,
                    host,
                    active: () => this.#owns(binding) && this.options.accepts(),
                    finalRevision: () => binding.selectionRevision,
                    changed: () => this.#wake(),
                    cancelOperation: () => {
                        if (binding.active?.type.startsWith('surface.preview.'))
                            binding.active.cancellation.cancel();
                    },
                    displayed: (value, presentation) => this.#observed(binding, value, presentation),
                });
            }
            this.#desired = null;
        }
        const desired = nativeCanvasDesired(host?.capabilities.imageFormats ?? null, geometry, item, nativeCanvasComparison(host) ? comparison : null, host?.capabilities.overview ? overview : null, this.options.accepts(), preparing, this.options.inputShown?.() ?? false);
        const previewChanged = this.#preview?.update(desired.input ? null : preview, desired.input) ?? false;
        if (this.#desired?.key === desired.key) {
            if (updateNativeCanvasDesired(this.#desired, desired) || previewChanged)
                this.#wake();
            return;
        }
        const material = this.#visibility.retention(this.#binding, this.#desired, desired, !!this.#preview?.observing);
        this.#busy.reset();
        this.#desired = desired;
        // A key changes with its content, so the preview sees every new choice here.
        if (this.#preview?.covers(desired) && this.#binding)
            this.#binding.selection = null;
        if (!material.retainedFinal)
            this.options.viewport(null);
        if (this.#viewport && !material.retainedFinal)
            this.#cancelViewport(this.#viewport);
        // A previous allocation can no longer be presented after the native window resizes.
        // Cancel its acknowledgement wait so the current geometry can reach the host.
        if (this.#binding?.active?.dependsOnView && !material.retainedFinal)
            this.#binding.active.cancellation.cancel();
        this.#visibility.pending(desired, material, !!host);
        this.#wake();
    }
    /** Refuse preview bytes until a committed, observed binding owns the logical interest. */
    wants() {
        return !this.options.inputShown?.() && (this.#preview?.wants() ?? false);
    }
    /** Forward immutable encoded bytes without constructing a second renderer or mutation queue. */
    receive(preview, blob) {
        if (this.options.inputShown?.())
            return;
        this.#preview?.receive(preview, blob);
    }
    /** Expose only local encoded custody; native decoded pixels remain host-owned. */
    diagnostics() {
        return nativeCanvasDiagnostics(this.#preview, this.#binding, this.#desired, this.#visibility.visible);
    }
    /** Whether the host committed this presentation; before that it holds the host's staging slot. */
    get committed() {
        return this.#binding?.committed === true;
    }
    /** Report implemented live preview support independently of whether pixels have arrived. */
    get previewAvailable() {
        return this.#preview?.observing ?? false;
    }
    /** Only acknowledged output pixels of this attachment can bridge two final selections. */
    get replacing() {
        return this.#visibility.replacing(this.#desired);
    }
    /** Admit one discrete intent into the existing presentation stream, replacing only older intent. */
    viewport(command, scope) {
        const binding = this.#binding;
        if (!binding ||
            this.replacing ||
            !(this.options.inputShown?.() ||
                nativeCanvasNavigable(this.#desired, this.#preview, binding.selectionRevision)) ||
            !binding.host.capabilities.viewportState ||
            !scope.current() ||
            command.type === 'read' ||
            !binding.host.capabilities.viewportCommands.includes(command.type))
            return Promise.resolve(false);
        const previous = this.#viewport;
        if (previous)
            this.#cancelViewport(previous);
        const intent = new NativeCanvasViewportIntent(command, scope, (cancelled) => this.#cancelViewport(cancelled), (finished) => {
            if (this.#viewport === finished)
                this.#viewport = null;
        });
        this.#viewport = intent;
        intent.observe();
        if (this.#viewport === intent)
            this.#wake();
        return intent.result;
    }
    /**
     * Publish a host-settled gesture camera like a commanded one, only while its selection is the
     * bound one and the shown camera already belongs to the desired presentation; the caller has
     * matched the attachment address. A stale or superseded camera is ignored.
     */
    settled(selectionRevision, viewport) {
        const binding = this.#binding;
        if (binding?.selectionRevision === selectionRevision &&
            binding.viewportKey === this.#desired?.key &&
            this.#owns(binding))
            this.options.viewport(viewport);
    }
    /** Keep a forwarded operation awaiting native acknowledgement; withdraw unsent intent locally. */
    #cancelViewport(intent) {
        if (intent.running)
            this.#binding?.active?.cancellation.cancel();
        else
            intent.complete(false);
    }
    /** Revoke the exact surface before releasing its transport and late completions. */
    dispose() {
        if (this.#disposed)
            return this.#retirement.pending ?? Promise.resolve();
        this.#disposed = true;
        this.#desired = null;
        return this.#retire();
    }
    /** Mark the desired state changed and resume the operation stream if it is idle. */
    #wake() {
        this.#dirty = true;
        this.#start();
    }
    #start() {
        if (this.#running ||
            this.#retirement.pending ||
            this.#busy.pending ||
            !this.#binding ||
            !this.#desired)
            return;
        this.#running = true;
        void this.#run().finally(() => {
            this.#running = false;
            if (this.#dirty && !this.#disposed)
                this.#start();
        });
    }
    /**
     * Converge the bound surface on the newest desired state, one native mutation at a time.
     * Each pass prepares, places, selects and commits in order, then places a comparison divider,
     * serves viewport intent and finally one preview transfer step; a change during any await
     * marks the run dirty again. A newer divider never cancels an in-flight placement, so one
     * placement is in flight and only the newest value waits behind it.
     */
    async #run() {
        while (this.#dirty && !this.#disposed && !this.#busy.pending) {
            this.#dirty = false;
            const binding = this.#binding;
            const desired = this.#desired;
            if (!binding || !desired || !this.#owns(binding))
                return;
            try {
                if ((desired.shown ||
                    (desired.empty &&
                        (this.options.acceptsPreparation() ||
                            (desired.previewable && this.#preview?.observing)))) &&
                    desired.geometry &&
                    !binding.prepared) {
                    const result = await this.#send(binding, { type: 'surface.prepare' });
                    if (!this.#owns(binding))
                        return;
                    if (result.status !== 'ready') {
                        this.#failed(desired, result);
                        continue;
                    }
                    binding.prepared = true;
                    this.options.surfaced?.();
                }
                if (!this.#current(binding, desired))
                    continue;
                const geometry = nativeMaterialGeometry(binding, desired, this.#preview?.observing ?? false);
                if (!geometry)
                    continue;
                const geometryKey = JSON.stringify(geometry);
                if (geometryKey !== binding.geometry) {
                    const result = await this.#send(binding, { type: 'surface.geometry', geometry });
                    if (!this.#owns(binding))
                        return;
                    if (result.status !== 'applied') {
                        // A routing/layout wake may update this desired object while its geometry awaits a reply.
                        // Consume that queued update after cancellation instead of failing away its wake.
                        if (result.status === 'cancelled' && this.#dirty && this.#current(binding, desired))
                            continue;
                        // Pixels kept shown through a resize cannot present at a rejected allocation.
                        if (this.#current(binding, desired))
                            this.#visibility.hide();
                        this.#failed(desired, result);
                        continue;
                    }
                    binding.geometry = geometryKey;
                    binding.lastGeometry = geometry;
                    this.options.backdropChanged?.();
                }
                if (!this.#current(binding, desired))
                    continue;
                if (!desired.shown) {
                    if (!desired.previewable || !this.#preview?.observing) {
                        if (desired.empty)
                            this.options.prepared();
                        continue;
                    }
                }
                const selection = nativeCanvasSelection(desired, this.options.inspection);
                const covered = this.#preview?.supersedes(desired.item, binding.selection !== null);
                if (selection && selection.key === binding.refused && !covered) {
                    this.#refused();
                    continue;
                }
                if (selection && selection.key !== binding.selection && !covered) {
                    const preview = this.#preview;
                    preview?.selecting();
                    let selectionRevision = 0;
                    const result = await this.#send(binding, selection.operation, (revision) => {
                        selectionRevision = revision;
                    }).finally(() => preview?.selectionFinished());
                    if (result.status !== 'applied')
                        preview?.selectionRefused();
                    if (!this.#owns(binding))
                        return;
                    if (!this.#current(binding, desired))
                        continue;
                    if (result.status === 'error') {
                        binding.refused = selection.key;
                        this.#refused();
                        this.options.report(new Error(result.message || NATIVE_CANVAS_RESULT_FAILURE));
                        continue;
                    }
                    if (result.status !== 'applied') {
                        this.#failed(desired, result);
                        continue;
                    }
                    binding.selection = selection.key;
                    binding.refused = null;
                    binding.selectionRevision = selectionRevision;
                    preview?.selected();
                }
                if (!this.#current(binding, desired))
                    continue;
                this.options.prepared();
                if (!this.options.accepts())
                    continue;
                if (!binding.committed) {
                    const result = await this.#send(binding, { type: 'surface.commit' });
                    if (!this.#owns(binding))
                        return;
                    if (result.status !== 'applied') {
                        this.#failed(desired, result);
                        continue;
                    }
                    binding.committed = true;
                    this.options.hosted?.();
                    this.options.backdropChanged?.();
                }
                if (!this.#current(binding, desired))
                    continue;
                // Layout can change in place while the host prepares the preceding grid.
                if (selection?.operation.type === 'surface.overview' &&
                    binding.selection === selection.key) {
                    this.#visibility.present(desired);
                    this.options.overviewPresented?.(selection.operation.cells);
                }
                // A committed selection owns the pixels before the separate camera read completes.
                if (desired.item && binding.selection === selection?.key && !covered) {
                    this.#visibility.present(desired);
                }
                const wipe = nativeCanvasWipe(desired);
                if (wipe && wipe.key !== binding.wipe) {
                    const result = await this.#send(binding, {
                        type: 'surface.viewport.request',
                        command: wipe.command,
                    });
                    if (!this.#owns(binding))
                        return;
                    const current = this.#current(binding, desired);
                    if (result.status === 'applied' && 'viewport' in result) {
                        // The host placed this divider even when a newer one is now pending behind it.
                        binding.wipe = wipe.key;
                        if (current) {
                            binding.viewportKey = desired.key;
                            this.options.viewport(result.viewport);
                        }
                    }
                    else if (result.status === 'cancelled')
                        this.#dirty ||= current;
                    else
                        this.#failed(desired, result);
                    if (!current || binding.wipe !== wipe.key)
                        continue;
                }
                const intent = this.#viewport;
                if (intent && !intent.scope.current())
                    intent.complete(false);
                const admitted = this.#viewport;
                // A watch can admit the next JPEG after a cancelled selection has removed its camera.
                // Read an automatic preview camera only after the host acknowledges actual preview pixels.
                if (admitted ||
                    ((desired.item ||
                        (desired.previewable &&
                            this.#preview?.displayed &&
                            binding.selectionRevision !== null)) &&
                        binding.host.capabilities.viewportState &&
                        binding.viewportKey !== desired.key)) {
                    if (admitted) {
                        admitted.running = true;
                        binding.viewportKey = null;
                        this.options.viewport(null);
                    }
                    const displayEpoch = this.#preview?.epoch;
                    try {
                        const result = await this.#send(binding, {
                            type: 'surface.viewport.request',
                            command: admitted?.command ?? { type: 'read' },
                        });
                        const current = this.#current(binding, desired) &&
                            displayEpoch === this.#preview?.epoch &&
                            (!admitted || (this.#viewport === admitted && admitted.scope.current()));
                        if (current && result.status === 'applied' && 'viewport' in result) {
                            binding.viewportKey = desired.key;
                            this.options.viewport(result.viewport);
                            admitted?.complete(true);
                        }
                        else {
                            const presentation = this.#preview?.pendingPresentation;
                            const claimed = !!(this.#preview?.preparing || this.#preview?.displayed);
                            const rejection = viewportRejection(result.status, !!admitted, current, claimed);
                            if (current && result.status === 'stale' && presentation)
                                binding.viewportRecovery = { desired, presentation };
                            if (rejection.settled)
                                binding.viewportKey = desired.key;
                            admitted?.complete(false);
                            if (rejection.retry && this.#current(binding, desired))
                                this.#dirty = true;
                            if (rejection.parked) {
                                this.#failedIntent();
                                this.#desired = null;
                            }
                            else if (rejection.failed)
                                this.#failed(desired, result);
                            continue;
                        }
                    }
                    catch (error) {
                        if (this.#current(binding, desired) &&
                            displayEpoch === this.#preview?.epoch &&
                            (!admitted || (this.#viewport === admitted && admitted.scope.current())))
                            throw error;
                        this.options.report(error);
                        continue;
                    }
                    finally {
                        admitted?.complete(false);
                    }
                }
                const previewStep = this.#preview?.next();
                if (previewStep) {
                    try {
                        const result = await this.#send(binding, previewStep.operation, previewStep.started);
                        if (!this.#owns(binding))
                            return;
                        previewStep.settled(result);
                    }
                    catch (error) {
                        previewStep.failed(error);
                    }
                    this.#dirty = true;
                    continue;
                }
                if (this.#current(binding, desired)) {
                    this.#busy.reset();
                    this.#visibility.settle(desired, this.#preview, binding.selectionRevision);
                }
            }
            catch (error) {
                if (this.#current(binding, desired)) {
                    if (this.replacing)
                        this.#visibility.hide();
                    this.#failedIntent();
                    this.options.status({ state: 'error', message: NATIVE_CANVAS_PRESENTATION_FAILURE });
                }
                this.options.report(error);
            }
        }
    }
    /** Delegate through the same binding record for every operation. */
    #send(binding, operation, assigned) {
        return sendNativeCanvasOperation(binding, this.options.address, operation, assigned);
    }
    /** Let a native display transition supersede any still-pending final-camera acknowledgement. */
    #observed(binding, display, presentation) {
        if (!this.#owns(binding))
            return;
        const recovery = binding.viewportRecovery;
        if (display && this.#desired === null && recovery && recovery.presentation === presentation) {
            this.#desired = recovery.desired;
            binding.viewportRecovery = null;
        }
        if (binding.active?.type === 'surface.viewport.request')
            binding.active.cancellation.cancel();
        this.#viewport?.complete(false);
        this.options.preview(display?.type === 'preview');
        this.options.viewport(display && 'viewport' in display ? display.viewport : null);
        if (display) {
            binding.viewportKey = this.#desired?.key ?? null;
            this.#visibility.observed(binding, this.#desired, display.type);
        }
    }
    #owns(binding) {
        return (!this.#disposed &&
            this.#binding === binding &&
            (this.options.accepts() || this.options.acceptsPreparation()));
    }
    #current(binding, desired) {
        return this.#owns(binding) && this.#desired === desired;
    }
    /**
     * Say in the pane that the host could not show this result, e.g. an undecodable file. The
     * prepared surface stays usable: readiness completes and stale pixels are hidden.
     */
    #refused() {
        this.options.prepared();
        this.#visibility.hide();
        this.#failedIntent();
        this.options.status({ state: 'error', message: NATIVE_CANVAS_RESULT_FAILURE });
    }
    /** Publish a failed operation. */
    #failed(desired, result) {
        if (this.#desired !== desired)
            return;
        if (this.#busy.schedule(result, this.options.clock, () => this.#wake())) {
            this.options.status({ state: 'loading', message: 'Waiting for the native canvas.' });
            return;
        }
        if (this.replacing)
            this.#visibility.hide();
        this.#failedIntent();
        // A staged sibling temporarily owns native mutation. Its release explicitly refreshes
        // the retained attachment; permit that refresh to reconcile previously rejected geometry.
        if (result.status === 'stale')
            this.#desired = null;
        this.options.status(nativeCanvasFailureStatus(result));
        if (result.status === 'error')
            this.options.report(new Error(result.message || NATIVE_CANVAS_PRESENTATION_FAILURE));
    }
    /** Settle unsent intent when its required presentation fails, without retrying that presentation. */
    #failedIntent() {
        this.#dirty = false;
        if (!this.#preview?.displayed)
            this.options.viewport(null);
        if (this.#viewport && !this.#viewport.running)
            this.#viewport.complete(false);
    }
    /** Observe the host's release acknowledgement before allowing another binding to prepare. */
    #retire() {
        this.#busy.reset();
        this.#visibility.hide();
        this.options.viewport(null);
        this.options.preview(false);
        this.#preview?.dispose();
        this.#preview = null;
        if (this.#viewport)
            this.#cancelViewport(this.#viewport);
        const binding = this.#binding;
        this.#binding = null;
        if (binding?.committed)
            this.options.hosted?.();
        return this.#retirement.release(binding, this.options.address, () => this.#start(), this.options.report);
    }
}
