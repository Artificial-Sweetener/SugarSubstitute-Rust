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
/** Install one stable SugarCubes boundary around Comfy's prompt queue. */
import { isRecord } from '../../types/common.js';
import { ComfyQueuePresses } from './ComfyQueuePresses.js';
import { ObservedPrompt } from './ObservedPrompt.js';
/** What ComfyUI's queue loop reads from a hand-over that put nothing in the queue. */
const nothingQueued = () => ({ node_errors: {} });
/**
 * Own the sole SugarCubes host queue interaction across workflow lifecycles.
 *
 * A prompt that becomes several, one per scene, is taken from the live workflow whole before the
 * first of them is sent. Whatever the page shows meanwhile, they are queued as pressed, in order.
 */
export class ComfyPromptQueueBridge {
    #api;
    #presses;
    #preflight;
    #transform;
    #prepare;
    #captureDirect;
    #shouldExecuteDirect;
    #observer;
    #expand;
    #installation = null;
    /** Bind one stable host API and one application-level prompt pipeline. */
    constructor(options) {
        this.#api = options.api;
        this.#presses = options.presses ?? new ComfyQueuePresses();
        this.#preflight = options.preflight ?? (() => undefined);
        this.#transform = options.transform;
        this.#prepare = options.prepare ?? ((payload) => payload);
        this.#captureDirect = options.captureDirect ?? null;
        this.#shouldExecuteDirect = options.shouldExecuteDirect ?? (() => true);
        this.#observer = options.observer;
        this.#expand = options.expand ?? (() => null);
    }
    /** Install the bridge exactly once. */
    install() {
        if (this.#installation)
            return;
        const original = this.#api.queuePrompt;
        if (!original)
            throw new TypeError('Comfy queuePrompt is unavailable.');
        const clear = this.#api.clearItems;
        const installation = {
            active: true,
            original,
            wrapper: async (position, payload, options) => installation.active
                ? await this.#queue(installation, position, payload, options)
                : await original.call(this.#api, position, payload, options),
            clear: clear
                ? {
                    original: clear,
                    wrapper: async (type) => {
                        if (installation.active && type === 'queue')
                            await this.stopSending();
                        return await clear.call(this.#api, type);
                    },
                }
                : null,
            pending: new Set(),
            sending: new Set(),
        };
        this.#api.queuePrompt = installation.wrapper;
        if (installation.clear)
            this.#api.clearItems = installation.clear.wrapper;
        this.#presses.install();
        this.#installation = installation;
    }
    /**
     * Drop every prompt the presses made so far have not sent yet. Settles once none is on its way to
     * ComfyUI, so a caller that empties the queue next leaves nothing of those presses behind.
     */
    async stopSending() {
        this.#presses.stop();
        await Promise.allSettled([...(this.#installation?.sending ?? [])]);
    }
    /** Restore the host queue only while this bridge remains its current owner. */
    dispose() {
        const installation = this.#installation;
        if (!installation)
            return;
        installation.active = false;
        if (this.#api.queuePrompt === installation.wrapper)
            this.#api.queuePrompt = installation.original;
        if (installation.clear && this.#api.clearItems === installation.clear.wrapper)
            this.#api.clearItems = installation.clear.original;
        this.#presses.dispose();
        for (const prompt of installation.pending)
            prompt.cancelled();
        installation.pending.clear();
        this.#installation = null;
    }
    /** Queue what one hand-over from ComfyUI stands for, and answer with the last reply. */
    async #queue(installation, position, payload, options) {
        const stopped = this.#presses.watch();
        if (stopped())
            return nothingQueued();
        const prompts = (this.#expand(payload) ?? [payload]).map((prompt) => {
            const observed = new ObservedPrompt(this.#observer, prompt);
            installation.pending.add(observed);
            return { prompt, observed };
        });
        const unsent = new Set(prompts.map(({ observed }) => observed));
        try {
            const captured = await this.#capture(prompts.map(({ prompt }) => prompt), options);
            let reply = nothingQueued();
            let first = null;
            for (const [index, { observed }] of prompts.entries()) {
                const prompt = captured[index];
                if (!prompt || stopped())
                    break;
                unsent.delete(observed);
                observed.prepared(prompt.preparation);
                const place = scenePosition(position, index, prompts.length, first);
                const sending = prompt.send(place, (outgoing) => installation.original.call(this.#api, place, outgoing, options));
                installation.sending.add(sending);
                try {
                    reply = await sending;
                }
                catch (error) {
                    observed.rejected(error);
                    throw error;
                }
                finally {
                    installation.sending.delete(sending);
                }
                observed.accepted(reply);
                if (index === 0)
                    first = isRecord(reply) ? reply.number : null;
            }
            return reply;
        }
        catch (error) {
            if (unsent.size === prompts.length)
                for (const prompt of unsent)
                    prompt.rejected(error);
            throw error;
        }
        finally {
            for (const prompt of unsent)
                prompt.cancelled();
            for (const { observed } of prompts)
                installation.pending.delete(observed);
        }
    }
    /** Read every prompt of one submission from the live workflow at once, then complete them all. */
    async #capture(prompts, options) {
        const submission = {};
        const ready = prompts.map((prompt) => {
            const direct = this.#captureDirect && this.#shouldExecuteDirect(prompt) ? this.#captureDirect : null;
            if (direct)
                this.#preflight();
            return { direct, payload: this.#prepare(prompt, submission) };
        });
        return await Promise.all(ready.map(async ({ direct, payload }) => {
            if (direct)
                return await direct(payload, options, submission);
            const preparation = await this.#transform(payload, submission);
            return {
                preparation,
                send: async (_position, submit) => await submit(preparation.payload),
            };
        }));
    }
}
/**
 * Place the scenes of one submission so that they run in order.
 *
 * Position 0 is the end of the queue, where each scene follows the one before it. ComfyUI numbers
 * its jobs in whole steps and -1 takes a number before all of them, so the first scene is sent
 * there and the rest go between its number and the next job's.
 */
function scenePosition(position, index, count, first) {
    if (index === 0 || position === 0)
        return position;
    const start = position === -1 ? first : position;
    return typeof start === 'number' ? start + index / count : position;
}
