import { decodeComfyMedia } from '../../execution/infrastructure/ComfyMediaDecoder.js';
import { isRecord } from '../../types/common.js';
const indexFile = 'latest-v1.json';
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
    async read() {
        try {
            return new Map([...(await this.#read()), ...this.#recent]);
        }
        catch (error) {
            this.warn(error);
            return this.#recent;
        }
    }
    remember(path, file) {
        this.#recent.set(path, file);
        this.#writes = this.#writes
            .then(async () => {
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
        })
            .catch(this.warn);
        return this.#writes;
    }
}
