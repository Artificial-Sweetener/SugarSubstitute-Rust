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
/**
 * Tell a host which device the person chose for its canvas, and learn what it offers, through
 * the `sugarcubes.canvas-renderer` protocol (`integrations/contracts/canvas-renderer.schema.json`).
 *
 * The page keeps the choice. It tells the host as the link starts, which is before the page first
 * uses the canvas, and again whenever the choice changes; then it asks what the host offers. Every
 * host message is admitted through the generated guard before it is read. Which device draws is
 * the host's decision: the page only states a preference.
 */
import { NativePanelAnnouncements } from '../embedded/NativePanelCapacity.js';
import { isCanvasRendererStateMessage, } from '../embedded/CanvasRendererRuntime.js';
/** Protocol identifier shared with desktop hosts. */
export const CANVAS_RENDERER_PROTOCOL = 'sugarcubes.canvas-renderer';
/** The preference that leaves the device to the host. */
export const HOST_CHOSEN_RENDERER = 'default';
/** Keep the host told of the choice and the choice's owner shown the host's newest state. */
export class HostCanvasRendererLink {
    transport;
    preferences;
    report;
    #stops = [];
    #revision = -1;
    #started = false;
    #disposed = false;
    /** What waits for the host to have heard the preference; null once it has, or cannot. */
    #waiting = [];
    #announcements = new NativePanelAnnouncements((message) => this.transport.send(message), (error) => {
        this.report(error);
        this.dispose();
    });
    constructor(transport, preferences, report) {
        this.transport = transport;
        this.preferences = preferences;
        this.report = report;
    }
    /** State the preference first, so the host has it before the canvas is used; then watch. */
    start() {
        if (this.#started || this.#disposed)
            return;
        this.#started = true;
        this.#stops.push(this.transport.subscribe((value) => this.#receive(value)));
        this.#prefer(this.preferences.read());
        this.#stops.push(this.preferences.subscribe((value) => this.#prefer(value)));
        this.#send({ ...this.#envelope(), type: 'watch' });
    }
    /**
     * Run `proceed` once the host has heard the preference. The bridge carries the preference and
     * canvas requests on separate lanes, so only the host's answer proves the order: its first
     * state follows the preference and the watch that asked for it. A link that ended, or could
     * not send, keeps nothing waiting.
     */
    afterStated(proceed) {
        if (this.#waiting)
            this.#waiting.push(proceed);
        else
            proceed();
    }
    #release() {
        const waiting = this.#waiting;
        this.#waiting = null;
        for (const proceed of waiting ?? []) {
            try {
                proceed();
            }
            catch (error) {
                this.report(error);
            }
        }
    }
    /** Stop listening and withdraw what the choice's owner shows for this host. */
    dispose() {
        this.#announcements.dispose();
        if (this.#disposed)
            return;
        this.#disposed = true;
        this.#release();
        for (const stop of this.#stops.splice(0))
            stop();
        this.preferences.dispose();
    }
    #envelope() {
        return {
            protocol: CANVAS_RENDERER_PROTOCOL,
            version: 1,
            session: this.transport.session,
        };
    }
    #prefer(value) {
        this.#send({ ...this.#envelope(), type: 'preference', value });
    }
    #receive(value) {
        if (!isCanvasRendererStateMessage(value) || value.session !== this.transport.session)
            return;
        // An answer to a repeated watch repeats a state already heard.
        if (value.revision <= this.#revision)
            return;
        this.#revision = value.revision;
        this.#release();
        try {
            this.preferences.present({
                active: value.active,
                fallback: value.fallback,
                choices: value.choices,
            });
        }
        catch (error) {
            this.report(error);
        }
    }
    /** Send one message; a transport failure retires the link and is reported once. */
    #send(message) {
        if (this.#disposed)
            return;
        this.#announcements.publish(message.type, message);
    }
}
