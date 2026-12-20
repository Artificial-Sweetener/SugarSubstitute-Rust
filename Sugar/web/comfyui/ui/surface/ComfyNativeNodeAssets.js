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
/** Share the component and active renderer between mounted clients of one Comfy application. */
import { loadComfyNativeNodeComponent, loadComfyVueRuntime, } from './ComfyRuntimeModuleLoader.js';
import { comfyRuntimeReadiness } from '../core/ComfyRuntimeReadiness.js';
import { currentComfyNodeHost } from './ComfyNodeStateStore.js';
import { findComfyFrontendEntry } from './ComfyFrontendModuleGraph.js';
/** Coalesce one component and one runtime flight, including failure, per host generation. */
export class ComfyNativeNodeAssets {
    loadComponent;
    loadRuntime;
    current;
    #component = null;
    #runtime = null;
    #users = 0;
    #retired = false;
    constructor(loadComponent, loadRuntime, current = () => true) {
        this.loadComponent = loadComponent;
        this.loadRuntime = loadRuntime;
        this.current = current;
    }
    /** Test host identity without searching modules or visiting the render tree. */
    get active() {
        return !this.#retired && this.current();
    }
    /** Share the pure component across renderer lifetimes. */
    component() {
        if (!this.active)
            return Promise.reject(new Error('Comfy component was retired.'));
        return (this.#component ??= this.loadComponent().then((value) => {
            if (!this.active)
                throw new Error('Comfy component acquisition was superseded.');
            return value;
        }));
    }
    /** Retain the live layout subscriber only while there are renderer clients. */
    retain() {
        this.#users++;
    }
    /** Drop a successful layout subscriber independently of the immutable component. */
    release() {
        if (!this.#users || --this.#users)
            return;
        this.#releaseRuntime();
    }
    /** Unhook store writes and fail closed on late completions. */
    retire() {
        this.#retired = true;
        this.#releaseRuntime();
        this.#component = null;
    }
    #releaseRuntime() {
        const pending = this.#runtime;
        if (!pending)
            return;
        void pending.then((runtime) => {
            if (this.#runtime !== pending || (this.#users && !this.#retired))
                return;
            this.#runtime = null;
            runtime.requestSlotLayoutSync.dispose?.();
        }, () => undefined);
    }
    /** Never use a new store with the previous application's component. */
    runtime() {
        if (!this.active)
            return Promise.reject(new Error('Comfy runtime was retired.'));
        return (this.#runtime ??= this.loadRuntime().then((runtime) => {
            if (!this.active) {
                runtime.requestSlotLayoutSync.dispose?.();
                throw new Error('Comfy renderer acquisition was superseded.');
            }
            return runtime;
        }));
    }
}
const applications = new WeakMap();
/** Scope the runtime, failures and cleanup to the entry, root, application and node store. */
export function comfyNativeNodeAssets(document) {
    const previous = applications.get(document);
    const entry = findComfyFrontendEntry(document);
    const script = Array.from(document.scripts).find((node) => node.src === entry);
    const currentHost = currentComfyNodeHost(document);
    const ready = comfyRuntimeReadiness(document);
    if (previous?.assets.active && previous.entry === entry)
        return previous.assets;
    previous?.retire();
    const current = () => !ready.aborted && (!script || (script.isConnected && script.src === entry)) && currentHost();
    const assets = new ComfyNativeNodeAssets(() => loadComfyNativeNodeComponent(document), () => loadComfyVueRuntime(document), current);
    const retire = () => {
        ready.removeEventListener('abort', retire);
        assets.retire();
        if (applications.get(document)?.assets === assets)
            applications.delete(document);
    };
    ready.addEventListener('abort', retire, { once: true });
    applications.set(document, { assets, entry, retire });
    return assets;
}
