import { canvasMediaAvailable } from '../domain/CanvasMedia.js';
import { retainedCanvasOutput } from './RetainedCanvasOutput.js';
const unavailable = Object.freeze({
    copy: false,
    file: false,
    drag: false,
    photoshop: false,
});
/** Combine final availability with the transfer owner's live or retained-byte capabilities. */
export function canvasOutputTransfers(transfer) {
    const subject = (item) => {
        const content = item.mediaKind === 'image' ? 'image' : 'media';
        const retained = canvasMediaAvailable(item) ? retainedCanvasOutput(item) : undefined;
        const actions = canvasMediaAvailable(item)
            ? transfer.capabilities(content, retained)
            : unavailable;
        return { content, retained, actions };
    };
    return {
        copy: (item, accepts, format, signal) => {
            const { actions, retained } = subject(item);
            return actions.copy
                ? transfer.copy(item.file, accepts, format, signal, retained)
                : Promise.resolve(false);
        },
        fileAction: (item, accepts, signal) => {
            const { actions, content, retained } = subject(item);
            return actions.file
                ? transfer.fileAction(item.file, accepts, signal, content, retained)
                : Promise.resolve(false);
        },
        mediaProfile: (item) => transfer.profile(item ? subject(item).retained : undefined),
        mediaCapabilities: (item) => subject(item).actions,
        photoshop: (document, layers, accepts, signal) => {
            const files = [];
            for (const layer of layers) {
                const { actions, retained } = subject(layer.item);
                if (!actions.photoshop)
                    return Promise.resolve(false);
                files.push({ file: layer.item.file, name: layer.name, ...(retained ? { retained } : {}) });
            }
            return transfer.photoshop(document, files, accepts, signal);
        },
        drag: (item, signal) => {
            const { actions, retained } = subject(item);
            return actions.drag ? transfer.drag(item.file, signal, retained) : Promise.resolve(null);
        },
    };
}
