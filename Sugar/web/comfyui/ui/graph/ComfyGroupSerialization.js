import { isRecord } from '../types/common.js';
import { getGroupSugarcubes, setGroupSugarcubes, } from './GroupMetadata.js';
const bindings = new WeakMap();
/** Share a single pair of callbacks until the final UI releases this native prototype. */
export function ensureGroupSerialization(adapter) {
    const prototype = adapter?.getLiteGraph?.()?.LGraphGroup?.prototype;
    if (!prototype)
        return () => { };
    const install = () => {
        const serialize = prototype.serialize;
        const configure = prototype.configure;
        const ownSerialize = Object.hasOwn(prototype, 'serialize');
        const ownConfigure = Object.hasOwn(prototype, 'configure');
        const wrappedSerialize = function (...args) {
            const payload = typeof serialize === 'function' ? serialize.apply(this, args) : { id: this.id };
            if (bindings.get(prototype) === binding) {
                const metadata = getGroupSugarcubes(this);
                if (metadata)
                    payload.sugarcubes = metadata;
            }
            return payload;
        };
        const wrappedConfigure = function (info, ...args) {
            const result = typeof configure === 'function' ? configure.call(this, info, ...args) : undefined;
            if (bindings.get(prototype) === binding && isRecord(info.sugarcubes)) {
                setGroupSugarcubes(this, info.sugarcubes);
            }
            return result;
        };
        const binding = {
            owners: 0,
            release() {
                bindings.delete(prototype);
                if (prototype.configure === wrappedConfigure) {
                    if (ownConfigure)
                        Reflect.set(prototype, 'configure', configure);
                    else
                        delete prototype.configure;
                }
                if (prototype.serialize === wrappedSerialize) {
                    if (ownSerialize)
                        Reflect.set(prototype, 'serialize', serialize);
                    else
                        delete prototype.serialize;
                }
            },
        };
        try {
            prototype.serialize = wrappedSerialize;
            prototype.configure = wrappedConfigure;
        }
        catch (error) {
            binding.release();
            throw error;
        }
        bindings.set(prototype, binding);
        return binding;
    };
    const binding = bindings.get(prototype) ?? install();
    binding.owners++;
    let active = true;
    return () => {
        if (!active)
            return;
        active = false;
        if (--binding.owners === 0)
            binding.release();
    };
}
