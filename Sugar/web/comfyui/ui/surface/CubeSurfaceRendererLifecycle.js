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
/** Own lazy Comfy renderer/runtime acquisition and release. */
import { queryVueMount } from '../core/ComfyVueMount.js';
import { comfyNativeNodeAssets } from './ComfyNativeNodeAssets.js';
import { ComfyVueNodeCardRenderer } from './ComfyVueNodeCardRenderer.js';
import { ComfyCubeMenu } from './ComfyNodeMenu.js';
import { findComfyNodeCardProvisions, findComfyVueAppContext } from './ComfyVueTree.js';
/** Retain renderer state only for the active Comfy Vue application. */
export class CubeSurfaceRendererLifecycle {
    options;
    renderer = null;
    #assets = null;
    createRenderer;
    constructor(options) {
        this.options = options;
        const providedRenderer = options.renderer;
        this.createRenderer =
            options.createRenderer ??
                (providedRenderer ? async () => providedRenderer : () => this.load());
    }
    /** Coalesce native renderer requests while allowing rejected acquisitions to retry. */
    getRenderer() {
        if (this.superseded)
            this.release();
        if (this.renderer)
            return this.renderer;
        const pending = this.createRenderer().catch((error) => {
            if (this.renderer === pending)
                this.renderer = null;
            throw error;
        });
        this.renderer = pending;
        return pending;
    }
    /** Check only the active application and mounted store before a presentation update. */
    get superseded() {
        return !!this.#assets && !this.#assets.active;
    }
    /** Hold one lease across card and slot requests until this renderer leaves the page. */
    #retainAssets() {
        if (!this.#assets) {
            this.#assets = comfyNativeNodeAssets(this.options.document);
            this.#assets.retain();
        }
        return this.#assets;
    }
    /** Reuse the same runtime for all boundary layout requests. */
    getRuntime() {
        if (this.superseded)
            this.release();
        return this.#retainAssets().runtime();
    }
    /** Release renderer state tied to a replaced Comfy Vue application. */
    release() {
        const renderer = this.renderer;
        this.renderer = null;
        this.#assets?.release();
        this.#assets = null;
        if (!renderer)
            return;
        void renderer
            .then((resolved) => resolved.dispose(), () => undefined)
            .catch((error) => {
            const reason = error instanceof Error ? error.message : String(error);
            this.options.logger.warn(`SugarCubes failed to dispose a replaced Nodes 2 renderer: ${reason}`, { reason, error });
        });
    }
    /** Dispose renderer state during presenter teardown. */
    dispose() {
        this.release();
    }
    async load() {
        const vueRoot = queryVueMount(this.options.document);
        if (!vueRoot)
            throw new Error('Comfy Vue application root is not mounted.');
        const appContext = findComfyVueAppContext(vueRoot);
        if (!appContext)
            throw new Error('Comfy Vue application context is not mounted.');
        const assets = this.#retainAssets();
        const [component, runtime] = await Promise.all([assets.component(), assets.runtime()]);
        if (assets !== this.#assets || !assets.active || findComfyVueAppContext(vueRoot) !== appContext)
            throw new Error('Comfy application changed during renderer acquisition.');
        const provides = findComfyNodeCardProvisions(vueRoot);
        const menu = new ComfyCubeMenu({
            select: (cube) => this.options.selectCube?.(cube) ?? false,
            load: () => runtime.loadNodeMenu(),
            logger: this.options.logger,
        });
        menu.prepare();
        return new ComfyVueNodeCardRenderer({
            component,
            appContext: provides ? { ...appContext, provides } : appContext,
            runtime,
            openCubeMenu: (cube, event) => void menu.open(cube, event),
            ...(this.options.recordedChanges ? { recordedChanges: this.options.recordedChanges } : {}),
        });
    }
}
