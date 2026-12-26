var _a;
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
/** Present the current workflow's native error details while masonry excludes the side panel. */
import { HostSurfaceObserver } from '../core/HostSurfaceObserver.js';
import { raiseHostSurface } from '../menus/FloatingSurface.js';
import { hostComfyStore } from '../core/ComfyPiniaStores.js';
import { ConfirmDialog } from '../dialogs/ConfirmDialog.js';
import { isRecord } from '../types/common.js';
const overlaySelector = '[data-testid="error-overlay"]';
/** Display only diagnostic fields. Execution inputs can include the entire workflow. */
function diagnostic(value) {
    if (!isRecord(value))
        return [];
    const lines = [];
    if (typeof value.prompt_id === 'string')
        lines.push('Job ' + value.prompt_id);
    if (typeof value.node_id === 'string' || typeof value.node_id === 'number')
        lines.push('Node ' + String(value.node_id));
    for (const item of [
        value.node_type,
        value.exception_type,
        value.exception_message,
        value.message,
        value.details,
    ]) {
        if (typeof item === 'string' && item.trim())
            lines.push(item);
    }
    if (Array.isArray(value.traceback))
        for (const line of value.traceback)
            if (typeof line === 'string')
                lines.push(line);
    return lines;
}
/** Read and dismiss the same graph even if the active tab changes while the dialog opens. */
function currentErrors(document) {
    const errors = hostComfyStore(document, 'executionError');
    if (!isRecord(errors))
        return null;
    if ('executionErrorFor' in errors || 'viewedDiagnostics' in errors) {
        const viewed = errors.viewedDiagnostics;
        const id = isRecord(viewed) ? viewed.rootGraphId : null;
        const overlay = hostComfyStore(document, 'errorOverlay');
        if (typeof id !== 'string' ||
            !id ||
            typeof errors.executionErrorFor !== 'function' ||
            typeof errors.promptErrorFor !== 'function' ||
            typeof errors.nodeErrorsFor !== 'function' ||
            !isRecord(overlay) ||
            typeof overlay.dismissErrorOverlay !== 'function')
            return null;
        return {
            message: details(errors.executionErrorFor(id), errors.promptErrorFor(id), errors.nodeErrorsFor(id)),
            dismiss: () => {
                if (typeof overlay.dismissErrorOverlay === 'function')
                    overlay.dismissErrorOverlay(id);
            },
        };
    }
    return {
        message: details(errors.lastExecutionError, errors.lastPromptError, errors.lastNodeErrors),
        dismiss: () => {
            if (typeof errors.dismissErrorOverlay === 'function')
                errors.dismissErrorOverlay();
        },
    };
}
/** Capture the same active run as the host overlay, including submission validation errors. */
function details(execution, prompt, nodes) {
    const lines = [...diagnostic(execution), ...diagnostic(prompt)];
    if (isRecord(nodes)) {
        for (const [id, node] of Object.entries(nodes)) {
            if (!isRecord(node) || !Array.isArray(node.errors))
                continue;
            const details = node.errors.flatMap(diagnostic);
            if (details.length)
                lines.push('Node ' + id, ...details);
        }
    }
    return lines;
}
/** Lease the native details button only for the lifetime of the panel constraint. */
export class ComfyMasonryErrors {
    document;
    static #details = new WeakMap();
    /** Let the user finish reading the job error before asking about a backend outage. */
    static async afterDetails(document, withdrawn, ask) {
        let current;
        while (!withdrawn.aborted && (current = this.#details.get(document)))
            await current;
        return !withdrawn.aborted && ask();
    }
    #observer = null;
    #release;
    #dialog = null;
    /** Resolve the live Vue application again after renderer or workflow changes. */
    constructor(document) {
        this.document = document;
    }
    /** Release both the capture handler and any presented error when the graph takes over. */
    update(presenting) {
        if (presenting === Boolean(this.#observer))
            return;
        if (presenting) {
            this.document.addEventListener('click', this.#open, true);
            this.#observer = new HostSurfaceObserver(this.document, overlaySelector, this.#sync);
            this.#sync();
        }
        else {
            this.#observer?.disconnect();
            this.#observer = null;
            this.#release?.();
            this.#release = undefined;
            this.document.removeEventListener('click', this.#open, true);
            this.#dialog?.close(false);
            this.#dialog = null;
        }
    }
    #sync = () => {
        this.#release?.();
        const overlay = this.document.querySelector(overlaySelector);
        if (!overlay) {
            this.#release = undefined;
            return;
        }
        overlay.dataset.scMasonryError = '';
        const lower = raiseHostSurface(overlay);
        this.#release = () => {
            lower();
            delete overlay.dataset.scMasonryError;
        };
    };
    #open = (event) => {
        if (event.defaultPrevented ||
            !(event.target instanceof Element) ||
            !event.target.closest('[data-testid="error-overlay-see-errors"]'))
            return;
        const current = currentErrors(this.document);
        if (!current?.message.length)
            return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.#dialog ??= new ConfirmDialog({ adapter: { getDocument: () => this.document } });
        const details = this.#dialog.open({
            title: 'Error details',
            message: current.message,
            showCancel: false,
            confirmLabel: 'Close',
        });
        _a.#details.set(this.document, details);
        void details.finally(() => {
            if (_a.#details.get(this.document) === details)
                _a.#details.delete(this.document);
        });
        current.dismiss();
    };
}
_a = ComfyMasonryErrors;
