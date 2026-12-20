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
/** Route stable Comfy command objects through Cube policy while preserving native behavior. */
import { comfyCommandIds } from '../core/ComfyCommandIds.js';
import { hostComfyStore } from '../core/ComfyPiniaStores.js';
import { displayedEditorGraph } from '../surface/ComfyEditorGraph.js';
import { isRecord } from '../types/common.js';
/**
 * The native command function and labels behind each installed wrapper. A second adapter, as a
 * reattached runtime or a second integration makes, wraps ComfyUI's own command instead of the first
 * wrapper, so one gesture runs Cube policy once.
 */
const nativeCommands = new WeakMap();
/** Own command and keybinding routing at Comfy's stable command-object boundary. */
export class ComfyCubeCommandAdapter {
    #document;
    #canvas;
    #contexts;
    #policy;
    #controller;
    #originals = [];
    /** Bind semantic collaborators without importing Comfy's hashed frontend modules. */
    constructor(options) {
        this.#document = options.document;
        this.#canvas = options.canvas;
        this.#contexts = options.contexts;
        this.#policy = options.policy;
        this.#controller = options.controller;
    }
    /** Wrap the existing command objects in place so keybindings retain object identity. */
    install() {
        if (this.#originals.length > 0)
            return;
        const store = requireCommandStore(this.#document);
        for (const binding of this.#bindings()) {
            const command = store.getCommand(binding.commandId);
            if (!command || typeof command.function !== 'function') {
                throw new Error(`Comfy command '${binding.commandId}' is unavailable.`);
            }
            const native = nativeCommands.get(command.function) ?? {
                execute: command.function,
                label: command._label,
                menubarLabel: command._menubarLabel,
            };
            const wrapper = (metadata) => {
                // A menu or keybinding can hold the old command while Pinia replaces its store.
                if (hostComfyStore(this.#document, 'command') !== store)
                    return;
                return this.#originals.includes(original)
                    ? binding.execute(native.execute, metadata)
                    : native.execute(metadata);
            };
            const presentation = () => this.#decision(binding.actionId).label;
            const original = { command, ...native, wrapper, presentation };
            nativeCommands.set(wrapper, native);
            this.#originals.push(original);
            command.function = wrapper;
            command._label = presentation;
            command._menubarLabel = presentation;
        }
    }
    /** Restore the exact native command objects and functions this adapter still holds. */
    dispose() {
        for (const original of this.#originals) {
            const { command, wrapper, presentation } = original;
            if (command.function === wrapper)
                command.function = original.execute;
            if (command._label === presentation)
                command._label = original.label;
            if (command._menubarLabel === presentation)
                command._menubarLabel = original.menubarLabel;
        }
        this.#originals.length = 0;
    }
    /** Declare every core command whose meaning changes at a Cube boundary. */
    #bindings() {
        return [
            this.#structuralBinding(comfyCommandIds.convertToSubgraph, 'convert'),
            this.#structuralBinding(comfyCommandIds.unpackSubgraph, 'unpack'),
            {
                commandId: comfyCommandIds.publishSubgraph,
                actionId: 'publish',
                execute: (native, metadata) => {
                    const selection = this.#selection();
                    const node = selection.cubeNodes[0];
                    return selection.isSingleCube && node
                        ? this.#controller.saveCube(node)
                        : native(metadata);
                },
            },
            {
                commandId: comfyCommandIds.editSubgraphWidgets,
                actionId: 'configure-interface',
                execute: (native, metadata) => {
                    const selection = this.#selection();
                    if (selection.containsCube || this.#isCubeRoot()) {
                        this.#controller.blocked('configure-interface');
                        return;
                    }
                    return native(metadata);
                },
            },
            {
                commandId: comfyCommandIds.saveWorkflow,
                actionId: 'save-workflow',
                execute: (native, metadata) => this.#isCubeRoot()
                    ? void this.#controller.saveActiveEditor(displayedEditorGraph(this.#canvas))
                    : native(metadata),
            },
            {
                commandId: comfyCommandIds.exitSubgraph,
                actionId: 'exit-container',
                execute: (native, metadata) => native(metadata),
            },
            {
                commandId: comfyCommandIds.setSubgraphDescription,
                actionId: 'set-description',
                execute: (native, metadata) => {
                    if (!this.#isCubeRoot())
                        return native(metadata);
                    const description = metadata?.description;
                    this.#controller.setDescription(description === undefined ? null : String(description));
                },
            },
            {
                commandId: comfyCommandIds.setSubgraphSearchAliases,
                actionId: 'set-search-aliases',
                execute: (native, metadata) => {
                    if (!this.#isCubeRoot())
                        return native(metadata);
                    this.#controller.blocked('search-aliases');
                },
            },
            {
                commandId: comfyCommandIds.clearWorkflow,
                actionId: 'clear-container',
                execute: (native, metadata) => this.#isCubeRoot()
                    ? void this.#controller.clearActiveCube(displayedEditorGraph(this.#canvas))
                    : native(metadata),
            },
        ];
    }
    /** Preserve native operations unless a selected operand is a Cube. */
    #structuralBinding(commandId, actionId) {
        return {
            commandId,
            actionId,
            execute: (native, metadata) => {
                if (!this.#selection().containsCube)
                    return native(metadata);
                this.#controller.blocked(actionId);
            },
        };
    }
    /** Resolve one dynamic policy decision for command labels and execution. */
    #decision(actionId) {
        return this.#policy.decide(actionId, this.#selection(), this.#contexts.resolveEditor(displayedEditorGraph(this.#canvas)));
    }
    /** Read the current renderer-independent selection classification. */
    #selection() {
        return this.#contexts.resolveSelection(this.#canvas);
    }
    /** Limit editor-command overrides to the root of a Cube definition. */
    #isCubeRoot() {
        return this.#contexts.resolveEditor(displayedEditorGraph(this.#canvas))?.isCubeRoot === true;
    }
}
/** Resolve ComfyUI's command store by its stable store id. */
function requireCommandStore(documentRef) {
    const commandStore = hostComfyStore(documentRef, 'command');
    if (!isRecord(commandStore) || typeof commandStore.getCommand !== 'function') {
        throw new Error('Comfy command store compatibility contract is unavailable.');
    }
    return commandStore;
}
