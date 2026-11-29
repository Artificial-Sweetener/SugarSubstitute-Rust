/** Retain the chosen host capability while following lifecycle-installed transaction hooks. */
export function captureComfyHistoryMethod(owner, name) {
    const value = owner[name];
    if (typeof value !== 'function')
        return null;
    return (...args) => {
        const current = owner[name];
        if (typeof current !== 'function')
            throw new TypeError(`Comfy history method ${name} is unavailable.`);
        return Reflect.apply(current, owner, args);
    };
}
