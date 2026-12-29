/**
 * Call `reconnected` each time, until the returned function is called.
 *
 * What ComfyUI sent in between is lost, and it no longer knows what the page had asked of it: it
 * forgets a page whose connection ends, and a restarted ComfyUI never knew it.
 */
export function onComfyReconnected(eventApi, reconnected) {
    const listener = () => reconnected();
    eventApi.addEventListener('reconnected', listener);
    return () => eventApi.removeEventListener('reconnected', listener);
}
