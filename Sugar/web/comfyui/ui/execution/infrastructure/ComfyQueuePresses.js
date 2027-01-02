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
/** Own the presses of ComfyUI's Run: which are still sending, which were stopped, which waits its turn. */
import { isRecord } from '../../types/common.js';
/**
 * Follow each press of Run from ComfyUI's own `app.queuePrompt` until its last prompt was sent.
 *
 * One press can hand over many prompts, one per batch count, and ComfyUI has no way to end a press
 * that is still doing so. A press stopped here hands over the rest to nobody, and a press made
 * after the stop starts once the stopped ones are through, so the two are never confused.
 */
export class ComfyQueuePresses {
    app;
    #sending = new Set();
    #reported = null;
    #stops = 0;
    /** Settles once every stopped press is through; null while none is on its way out. */
    #leaving = null;
    #installation = null;
    /** Read the live app when the queue boundary installs, once ComfyUI has made it. */
    constructor(app = () => null) {
        this.app = app;
    }
    /** Follow the app's presses; an app without a queue leaves every prompt outside a press. */
    install() {
        const app = this.app();
        if (this.#installation || !isRecord(app) || typeof app.queuePrompt !== 'function')
            return;
        const original = app.queuePrompt;
        const wrapper = (...args) => this.#follow(() => Reflect.apply(original, app, args));
        app.queuePrompt = wrapper;
        this.#installation = { app, original, wrapper };
    }
    /** Give the app its own queue back unless an extension wrapped it since. */
    dispose() {
        this.#reported = null;
        const installation = this.#installation;
        this.#installation = null;
        if (installation && installation.app.queuePrompt === installation.wrapper)
            installation.app.queuePrompt = installation.original;
    }
    /** End every press made so far. */
    stop() {
        this.#stops += 1;
        if (!this.#sending.size)
            return;
        const leaving = Promise.allSettled([...this.#sending]).then(() => {
            if (this.#leaving === leaving)
                this.#leaving = null;
        });
        this.#leaving = leaving;
    }
    /** Answer from now on whether the press handing over a prompt at this moment was stopped. */
    watch() {
        this.#reported = null;
        const stops = this.#stops;
        const stopped = this.#leaving !== null;
        return () => stopped || stops !== this.#stops;
    }
    /** Remember a rejection already presented while ComfyUI handles this handover. */
    reported(error) {
        if (this.#sending.size)
            this.#reported = error;
    }
    /** The next handover and the end of this press both release its rejection. */
    get reportedError() {
        return this.#reported;
    }
    /**
     * Press for one run once no other press is sending, so the next prompt handed over is this
     * press's own. The caller gets the press to make, and prepares and clears around it.
     */
    async alone(around) {
        const app = this.app();
        if (!isRecord(app) || typeof app.queuePrompt !== 'function')
            return 'unavailable';
        const stops = this.#stops;
        while (this.#sending.size)
            await Promise.allSettled([...this.#sending]);
        if (stops !== this.#stops)
            return 'cancelled';
        await around(async () => {
            await Reflect.apply(app.queuePrompt, app, [0, 1]);
        });
        return 'queued';
    }
    /** Count a press as sending from the moment it is made until ComfyUI is through with it. */
    async #follow(press) {
        const sending = this.#start(press);
        this.#sending.add(sending);
        try {
            return await sending;
        }
        finally {
            this.#sending.delete(sending);
            if (!this.#sending.size)
                this.#reported = null;
        }
    }
    /** Start at once, or after the stopped presses unless another stop ended this one too. */
    async #start(press) {
        if (this.#leaving) {
            const stops = this.#stops;
            await this.#leaving;
            if (stops !== this.#stops)
                return false;
        }
        return await press();
    }
}
