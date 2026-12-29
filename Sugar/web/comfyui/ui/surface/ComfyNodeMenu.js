import { findComfyFrontendModuleNear, NativeRendererCompatibilityError, } from './ComfyFrontendModuleGraph.js';
import { declaresComfyNodeMenu, resolveComfyNodeMenuFunction } from './ComfyRuntimeFunctions.js';
/** A card's own right-click handler takes the event, selects its node and then opens the menu. */
const CARD_MENU_HANDLER = /\bhandleContextMenu=([\w$]+)=>\{\1\.preventDefault\(\),\1\.stopPropagation\(\),[\w$]+\(\1,[\w$.]+\),([\w$]+)\(\1[,)]/g;
/** Name the function the card opens its menu with, so that only its module is read. */
function cardMenuBindings(source) {
    return new Set([...source.matchAll(CARD_MENU_HANDLER)].flatMap((match) => match[2] ?? []));
}
/** Follow Comfy's card component to the function it opens its node menu with. */
export async function loadComfyNodeMenu(nodeComponentUrl, fetchText, importModule) {
    const owner = await findComfyFrontendModuleNear(nodeComponentUrl, (module) => declaresComfyNodeMenu(module.source), fetchText, cardMenuBindings);
    const open = owner && resolveComfyNodeMenuFunction(await importModule(owner.url), owner.source);
    if (!open)
        throw new NativeRendererCompatibilityError('Comfy node menu is unavailable.');
    return (event) => {
        open(event);
    };
}
/** Comfy's node menu acts on the selection, so the Cube is selected before the menu opens. */
export class ComfyCubeMenu {
    options;
    #opener = null;
    constructor(options) {
        this.options = options;
    }
    /** Find Comfy's function ahead of the first right-click. A failure is reported when it matters. */
    prepare() {
        this.#load().catch(() => undefined);
    }
    /** Open the menu for this Cube, or none at all when Comfy cannot select it. */
    async open(cube, event) {
        if (!this.options.select(cube))
            return;
        try {
            (await this.#load())(event);
        }
        catch (error) {
            this.options.logger.warn("SugarCubes could not open Comfy's node menu.", { error });
        }
    }
    /** Share one search, and search again after a failure. */
    #load() {
        if (this.#opener)
            return this.#opener;
        const pending = this.options.load();
        this.#opener = pending;
        pending.catch(() => {
            if (this.#opener === pending)
                this.#opener = null;
        });
        return pending;
    }
}
