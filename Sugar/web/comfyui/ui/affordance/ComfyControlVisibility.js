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
/** Capture and restore the visibility of native controls temporarily replaced by Cube actions. */
export class ComfyControlVisibility {
    #element;
    #hidden;
    #display;
    #priority;
    constructor(element) {
        this.#element = element;
        this.#hidden = element.hidden;
        this.#display = element.style.getPropertyValue('display');
        this.#priority = element.style.getPropertyPriority('display');
    }
    hide() {
        this.#element.hidden = true;
        this.#element.style.setProperty('display', 'none', 'important');
    }
    restore() {
        this.#element.hidden = this.#hidden;
        if (this.#display)
            this.#element.style.setProperty('display', this.#display, this.#priority);
        else
            this.#element.style.removeProperty('display');
    }
}
const selectionMarker = 'data-sugarcubes-hidden-affordance';
/** Each mounted adapter retains its own controls, including detached selection menu rows. */
export class HiddenComfyControls {
    surface;
    #controls = new Map();
    constructor(surface) {
        this.surface = surface;
    }
    hide(element) {
        let saved = this.#controls.get(element);
        if (!saved) {
            saved = new ComfyControlVisibility(element);
            this.#controls.set(element, saved);
        }
        saved.hide();
        if (this.surface === 'selection')
            element.setAttribute(selectionMarker, 'true');
    }
    forgetDetached() {
        for (const element of this.#controls.keys()) {
            if (!element.isConnected)
                this.#controls.delete(element);
        }
    }
    restore() {
        for (const [element, saved] of this.#controls) {
            saved.restore();
            if (this.surface === 'selection')
                element.removeAttribute(selectionMarker);
        }
        this.#controls.clear();
    }
}
