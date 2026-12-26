import { isCanvasSurfaceComparison } from '../../core/embedded/CanvasRuntime.js';
import { comfyFileViewPath } from '../../core/ComfyFileView.js';
import { comfyMediaRelativePath } from '../../execution/infrastructure/ComfyMediaDecoder.js';
const extensions = {
    png: ['png'],
    jpeg: ['jpg', 'jpeg'],
    webp: ['webp'],
};
/** Qualify a live or restored file for the negotiated image decoder and the selected wire operation. */
export function nativeCanvasImage(item, formats, overview) {
    if (item.mediaKind !== 'image' || item.unavailable || item.file.type === 'input')
        return false;
    const itemId = nativeCanvasItemId(item.id);
    if (!isCanvasSurfaceComparison({ itemId, file: item.file }) ||
        (overview && Array.from(itemId).length > 1024))
        return false;
    const filename = comfyMediaRelativePath(item.file.filename, false);
    const subfolder = comfyMediaRelativePath(item.file.subfolder, true);
    if (!filename || subfolder === null || filename.includes('..'))
        return false;
    const leaf = filename.split('/').at(-1) ?? '';
    const dot = leaf.lastIndexOf('.');
    if (dot <= 0 ||
        !formats.some((format) => extensions[format].includes(leaf.slice(dot + 1).toLowerCase())))
        return false;
    return comfyFileViewPath({ filename, subfolder, type: item.file.type }, 'api').length <= 8192;
}
/**
 * Name one output image to the native host. The surface contract admits only `result:` identities,
 * but an image restored from a desktop session keeps its durable artifact UUID as its page identity
 * so retained-media lookup stays exact. The host treats the identity as an opaque key, so the prefix
 * carries the UUID into the contract's space without ever colliding with a live job's JSON identity.
 */
export function nativeCanvasItemId(id) {
    return isResultIdentity(id) ? id : `result:${id}`;
}
/** Whether an identity already lives in the host contract's `result:` space. */
function isResultIdentity(id) {
    return id.startsWith('result:');
}
