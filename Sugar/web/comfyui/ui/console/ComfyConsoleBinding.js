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
/** Resolve the frame's console shortcut against Comfy's live keybinding store. */
import { matchesComfyBinding } from '../core/ComfyPiniaStores.js';
/** The registered command shared by the frame, keyboard and Controls. */
export const toggleConsoleCommand = 'SugarCubes.ToggleConsole';
/** Comfy's console command supplies the default binding and standalone panel. */
export const COMFY_LOGS_COMMAND = 'Workspace.ToggleBottomPanelTab.logs-terminal';
/** Route before embedded editors isolate their keystrokes, consuming only the active binding. */
export class ComfyConsoleBinding {
    document;
    execute;
    /** Dispatch through Comfy's command service so all invocations share the same target. */
    constructor(document, execute) {
        this.document = document;
        this.execute = execute;
    }
    /** Attach once for this workspace. */
    setup() {
        this.document.addEventListener('keydown', this.#route, true);
    }
    /** Return every key to the host on release. */
    dispose() {
        this.document.removeEventListener('keydown', this.#route, true);
    }
    #route = (event) => {
        if (event.defaultPrevented ||
            event.isComposing ||
            !this.document.documentElement.hasAttribute('data-sc-substitute-frame') ||
            !matchesComfyBinding(this.document, event, toggleConsoleCommand, COMFY_LOGS_COMMAND))
            return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat)
            this.execute();
    };
}
