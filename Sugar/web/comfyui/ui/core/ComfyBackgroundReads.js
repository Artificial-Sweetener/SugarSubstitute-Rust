import { ComfyUnreachable } from './ComfyConnectionLoss.js';
import { onComfyReconnected } from './ComfyReconnection.js';
/**
 * Own every read that fills a surface before anybody opens it.
 *
 * ComfyUI being away is no failure of the surface and nothing a person could act on, so it is
 * logged, and the read is made again when ComfyUI is back. An answer that says no is reported.
 */
export class ComfyBackgroundReads {
    #owed = new Map();
    #logger;
    constructor(events, logger) {
        this.#logger = logger;
        onComfyReconnected(events, () => {
            const owed = [...this.#owed];
            this.#owed.clear();
            for (const [name, read] of owed)
                void this.#make(name, read);
        });
    }
    /** Make one named read now. A newer read of the same name replaces one that is still owed. */
    start(name, load, refused) {
        this.#owed.delete(name);
        return this.#make(name, { load, refused });
    }
    async #make(name, read) {
        try {
            await read.load();
        }
        catch (error) {
            if (!(error instanceof ComfyUnreachable)) {
                read.refused(error);
                return;
            }
            this.#owed.set(name, read);
            this.#logger.warn(`SugarCubes: ${name} will be read when ComfyUI is back.`, { error });
        }
    }
}
