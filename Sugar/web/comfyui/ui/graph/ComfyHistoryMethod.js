/** Retain the chosen host capability while following lifecycle-installed transaction hooks. */
export function captureComfyHistoryMethod(owner, name) {
    if (typeof owner[name] !== 'function')
        return null;
    /** Resolve the method once for each new bracket, preserving that bracket's receiver. */
    function current() {
        const method = owner[name];
        if (typeof method !== 'function')
            throw new TypeError(`Comfy history method ${name} is unavailable.`);
        return (...args) => Reflect.apply(method, owner, args);
    }
    return Object.assign((...args) => current()(...args), { current });
}
