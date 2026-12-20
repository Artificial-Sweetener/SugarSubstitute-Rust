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
/** Recover native renderer acquisition without surrendering the user's requested presentation. */
import { comfyRuntimeReadiness } from '../core/ComfyRuntimeReadiness.js';
import { ComfyRuntimeAssetUnavailableError } from './ComfyRuntimeAssetRequest.js';
/** Wait for Comfy reconnection only while a native presentation awaits its installed assets. */
export class NativeRendererAcquisition {
    document;
    logger;
    #generation = 0;
    #wake = null;
    /** Bind recovery to the owning document and diagnostics to the host's logging boundary. */
    constructor(document, logger = console) {
        this.document = document;
        this.logger = logger;
    }
    /** Retain selection during transport outages; fail closed for unsupported component contracts. */
    async acquire(load, discard) {
        this.cancel();
        const generation = this.#generation;
        let reported = false;
        while (generation === this.#generation) {
            const readiness = comfyRuntimeReadiness(this.document);
            try {
                const renderer = await load();
                if (!readiness.aborted && generation === this.#generation)
                    return renderer;
                discard?.(renderer);
            }
            catch (error) {
                if (generation !== this.#generation)
                    return null;
                if (readiness.aborted)
                    continue;
                if (!(error instanceof ComfyRuntimeAssetUnavailableError))
                    throw error;
                if (!reported)
                    this.logger.warn('SugarCubes native controls await an unavailable ComfyUI asset; acquisition will resume on reconnection.', { error, url: error.url });
                reported = true;
                await new Promise((resolve) => {
                    const wake = () => {
                        readiness.removeEventListener('abort', wake);
                        this.#wake = null;
                        resolve();
                    };
                    this.#wake = wake;
                    readiness.addEventListener('abort', wake, { once: true });
                });
            }
        }
        return null;
    }
    /** Retire pending recovery and ignore late responses from a departed presentation. */
    cancel() {
        this.#generation += 1;
        this.#wake?.();
        this.#wake = null;
    }
}
