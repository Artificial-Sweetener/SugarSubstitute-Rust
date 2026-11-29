import { HostSurfaceObserver } from '../core/HostSurfaceObserver.js';
/** Own selection resolution and mutation-observer lifecycle without rendering feature UI. */
export class ComfyCubeSelectionSurfaceAdapter {
    #document;
    #canvas;
    #contexts;
    #toolbox;
    #menus;
    #observer = null;
    #scheduled = false;
    /** Bind selection semantics to focused host-surface adapters. */
    constructor(options) {
        this.#document = options.document;
        this.#canvas = options.canvas;
        this.#contexts = options.contexts;
        this.#toolbox = options.toolbox;
        this.#menus = options.menus;
    }
    /** Observe Vue mounts and renderer switches, then reconcile immediately. */
    install() {
        this.#observer = new HostSurfaceObserver(this.#document.body, '[data-testid="selection-toolbox"],.p-contextmenu', () => this.#schedule(), { content: true });
        this.refresh();
    }
    /** Restore presentation mutations when Comfy replaces the Cube runtime. */
    dispose() {
        this.#observer?.disconnect();
        this.#toolbox.dispose();
        this.#menus.clear();
    }
    /** Reconcile each focused host surface from one semantic selection snapshot. */
    refresh() {
        this.#scheduled = false;
        const selection = this.#contexts.resolveSelection(this.#canvas);
        const cube = selection.isSingleCube ? (selection.cubeNodes[0] ?? null) : null;
        this.#toolbox.present(cube);
        this.#menus.present(selection.containsCube);
    }
    /** Coalesce mutation bursts produced by PrimeVue menu mounting. */
    #schedule() {
        if (this.#scheduled)
            return;
        this.#scheduled = true;
        queueMicrotask(() => this.refresh());
    }
}
