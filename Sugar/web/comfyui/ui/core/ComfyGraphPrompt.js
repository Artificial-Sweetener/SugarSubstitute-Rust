import { isRecord } from '../types/common.js';
/** Retain the optional host API result, including synchronous payloads and native rejections. */
export function optionalComfyGraphPrompt(app) {
    return app?.graphToPrompt?.();
}
/** Use the current method once on its application receiver when compilation is mandatory. */
export function requireComfyGraphPrompt(app, message) {
    const read = isRecord(app) ? app.graphToPrompt : null;
    if (typeof read !== 'function')
        throw new Error(message);
    return Reflect.apply(read, app, []);
}
