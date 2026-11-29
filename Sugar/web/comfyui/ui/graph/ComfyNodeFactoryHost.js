import { isRecord } from '../types/common.js';
/** Read an accessor once and preserve the native function identity. */
export function nativeNodeFactory(host) {
    return host.createNode;
}
/** Validate the mutable registry before installing a picker or preparing a placement. */
export function comfyNodeFactoryHost(value) {
    return isRecord(value) && typeof nativeNodeFactory(value) === 'function'
        ? value
        : null;
}
/** Replace the native slot after the picker has checked its previous owner. */
export function replaceNativeNodeFactory(host, factory) {
    host.createNode = factory;
}
/** Reacquire the renderer's current factory for each serialized widget rehydration. */
export function createLiveComfyNode(host, type) {
    return host ? (Reflect.apply(nativeNodeFactory(host), host, [type]) ?? null) : null;
}
