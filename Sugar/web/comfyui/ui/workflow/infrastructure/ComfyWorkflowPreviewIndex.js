import { decodeComfyMedia } from '../../execution/infrastructure/ComfyMediaDecoder.js';
import { isRecord } from '../../types/common.js';
const indexFile = 'latest-v1.json';
/** Writes of one preview, each read back, before a lost entry is left to the next run. */
const MERGE_ATTEMPTS = 3;
/** Serialize updates to the current Comfy user's index without storing images or changing graphs. */
export class ComfyWorkflowPreviewIndex {
    folder;
    warn;
    #recent = new Map();
    #writes = Promise.resolve();
    constructor(folder, warn) {
        this.folder = folder;
        this.warn = warn;
    }
    /** A damaged entry cannot supply a URL or prevent another workflow from opening. */
    async #read() {
        const text = await this.folder.read(indexFile);
        const result = new Map();
        if (text) {
            let data;
            try {
                data = JSON.parse(text);
            }
            catch (error) {
                this.warn(error);
                return result;
            }
            if (isRecord(data))
                for (const [path, raw] of Object.entries(data)) {
                    const image = decodeComfyMedia({ images: [raw] })?.payload.images[0];
                    if (image &&
                        image.file.type !== 'input' &&
                        (image.mediaKind === 'image' || image.mediaKind === 'animated'))
                        result.set(path, image.file);
                }
        }
        return result;
    }
    /**
     * Read the shared index, with this page's own previews for the workflows it does not hold yet.
     * Once the index holds a workflow's entry it answers for that workflow, so a newer preview
     * another page records is shown here too.
     */
    async read() {
        try {
            return new Map([...(await this.#read()), ...this.#recent]);
        }
        catch (error) {
            this.warn(error);
            return this.#recent;
        }
    }
    /**
     * Record a saved workflow's latest preview in the shared index.
     *
     * Another page of the same user can replace the index between this page's read and write, which
     * drops this entry. The write is read back and merged again while the entry is missing; an entry
     * that now names a different file is a newer preview and is kept. A preview lost all the same is
     * only a missing thumbnail: the workflow file, and the graph opened from it, never come from here.
     */
    remember(path, file) {
        this.#recent.set(path, file);
        this.#writes = this.#writes
            .then(async () => {
            for (let attempt = 0; attempt < MERGE_ATTEMPTS; attempt++) {
                await this.#merge(path, file);
                if ((await this.#read()).has(path)) {
                    if (this.#recent.get(path) === file)
                        this.#recent.delete(path);
                    return;
                }
            }
        })
            .catch(this.warn);
        return this.#writes;
    }
    async #merge(path, file) {
        const merge = async () => {
            const entries = await this.#read();
            entries.set(path, file);
            await this.folder.write(indexFile, JSON.stringify(Object.fromEntries(entries)));
        };
        try {
            await merge();
        }
        catch {
            // Windows can refuse Comfy's atomic replace while another reader holds the file.
            await new Promise((resolve) => setTimeout(resolve, 120));
            await merge();
        }
    }
}
