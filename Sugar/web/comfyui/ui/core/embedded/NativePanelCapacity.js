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
/** Separate transient admission pressure from a failed transport. */
import { isRecord } from '../../types/common.js';
/** Recognize the bridge's typed refusal without interpreting diagnostic prose. */
export function nativePanelCapacityRefused(error) {
    const cause = isRecord(error) ? error.cause : null;
    return isRecord(cause) && cause.code === 'panel.transport.capacity';
}
/** Hold only current state announcements while the bridge's independent control lane is full. */
export class NativePanelAnnouncements {
    send;
    failed;
    #pending = new Map();
    #wake = null;
    constructor(send, failed) {
        this.send = send;
        this.failed = failed;
    }
    /** Coalesce by caller-owned state identity, preserving the order of different announced facts. */
    publish(key, message) {
        this.#pending.set(key, message);
        if (this.#wake === null)
            this.#flush();
    }
    dispose() {
        if (this.#wake !== null)
            clearTimeout(this.#wake);
        this.#wake = null;
        this.#pending.clear();
    }
    #flush() {
        this.#wake = null;
        for (const [key, message] of this.#pending) {
            try {
                this.send(message);
            }
            catch (error) {
                if (nativePanelCapacityRefused(error)) {
                    this.#wake = setTimeout(() => this.#flush(), 25);
                    return;
                }
                this.dispose();
                this.failed(error);
                return;
            }
            if (this.#pending.get(key) === message)
                this.#pending.delete(key);
        }
    }
}
