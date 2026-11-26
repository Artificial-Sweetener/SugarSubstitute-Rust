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
/** Keep the person's choice of canvas device in Comfy's settings and offer the host's devices. */
import { ComfySettingStore } from './workspace/ComfySettingStore.js';
import { settingsCatalogFor } from './workspace/SettingsCatalog.js';
import { SettingsState } from './workspace/SettingsModel.js';
import { HOST_CHOSEN_RENDERER, } from '../core/canvas_renderer/HostCanvasRendererLink.js';
const RENDERER_ID = 'SugarCubes.Canvas.Renderer';
const SOFTWARE = 'cpu';
/** The longest value the protocol carries; a longer stored value reads as no choice. */
const MAXIMUM_VALUE = 64;
/** Name a host choice for the list; software drawing is named here, adapters by the host. */
function label(value, name) {
    return value === SOFTWARE ? 'Software' : name || value;
}
/**
 * Register the canvas device setting and its row, shown once the host has said what it offers.
 *
 * The stored value is the host's value for one device, or `default` while the person has not
 * chosen, when the row shows the device the host is drawing with. A chosen adapter the host no
 * longer lists stays selected, marked as not available, so the choice is neither lost nor hidden.
 */
export class CanvasRendererSettings {
    #listeners = new Set();
    #store;
    #choices = new SettingsState([]);
    #offered = new SettingsState(false);
    #stops = [];
    /**
     * The choice as last heard: Comfy's change callback can run before or after its own store
     * updates, so the callback's value is kept rather than read back.
     */
    #current = null;
    #state = null;
    constructor(app) {
        this.#store = new ComfySettingStore(app);
        this.#store.register({
            id: RENDERER_ID,
            name: 'Canvas device',
            type: 'hidden',
            defaultValue: HOST_CHOSEN_RENDERER,
            onChange: (value) => {
                const next = this.#decode(value);
                const before = this.#current;
                this.#current = next;
                // Registration reports the stored value: only a later, different one is a change.
                if (before === null || before === next)
                    return;
                this.#refresh();
                for (const listener of [...this.#listeners])
                    listener(next);
            },
        });
        this.#current ??= this.#decode(this.#store.get(RENDERER_ID));
        const stored = this.#store.value(RENDERER_ID, (value) => this.#decode(value));
        this.#stops.push(settingsCatalogFor(app).contribute('generation.output_canvas.renderer', {
            controls: [
                {
                    kind: 'choice',
                    value: {
                        read: () => this.#shown(),
                        write: (value) => stored.write(value),
                        subscribe: (listener) => {
                            const stops = [stored.subscribe(listener), this.#choices.subscribe(listener)];
                            return () => {
                                for (const stop of stops)
                                    stop();
                            };
                        },
                    },
                    choices: this.#choices,
                    width: 280,
                },
            ],
            visible: this.#offered,
        }));
    }
    /** The stored choice, or `default` while the person has made none. */
    read() {
        return this.#current ?? HOST_CHOSEN_RENDERER;
    }
    /** Observe changes of the choice until the returned release is called. */
    subscribe(listener) {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }
    /** Show what the host offers and what its canvas is drawing with. */
    present(state) {
        this.#state = state;
        this.#refresh();
    }
    /** Withdraw the row, as when the host's link ends. */
    dispose() {
        for (const stop of this.#stops.splice(0))
            stop();
        this.#state = null;
        this.#offered.set(false);
    }
    /** The value the list selects: the choice, or the host's device while there is none. */
    #shown() {
        const stored = this.read();
        return stored === HOST_CHOSEN_RENDERER ? (this.#state?.active ?? SOFTWARE) : stored;
    }
    #refresh() {
        const state = this.#state;
        if (!state)
            return;
        const choices = state.choices.map((choice) => ({
            value: choice.value,
            label: label(choice.value, choice.name),
        }));
        const shown = this.#shown();
        if (!choices.some((choice) => choice.value === shown))
            choices.push({ value: shown, label: `${shown} (not available)` });
        else if (state.fallback && shown !== SOFTWARE && state.active === SOFTWARE)
            for (const [index, choice] of choices.entries())
                if (choice.value === shown)
                    choices[index] = { ...choice, label: `${choice.label} (not available, using Software)` };
        this.#choices.set(choices);
        this.#offered.set(true);
    }
    #decode(value) {
        return typeof value === 'string' && value.length > 0 && value.length <= MAXIMUM_VALUE
            ? value
            : HOST_CHOSEN_RENDERER;
    }
}
