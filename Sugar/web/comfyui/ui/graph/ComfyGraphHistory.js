import { captureComfyHistoryMethod } from './ComfyHistoryMethod.js';
/** Begin a native edit when the graph advertises an optional begin hook. */
export function beginComfyGraphChange(graph) {
    graph?.beforeChange?.();
}
/** Finish a native edit against the graph and hook current at the call site. */
export function finishComfyGraphChange(graph) {
    graph?.afterChange?.();
}
/** Announce a Cube mutation using the hook read at notification time. */
export function announceComfyGraphChange(graph) {
    const after = graph.afterChange;
    if (typeof after === 'function')
        after.call(graph);
}
/** Model and seed widgets validate the hook before resolving its callable and receiver again. */
export function notifyComfyGraphFieldChange(readGraph) {
    if (typeof readGraph().afterChange === 'function') {
        const after = readGraph().afterChange;
        after.call(readGraph());
    }
}
/** Resolve both graph capabilities at setup, then dispatch to the current method on each original receiver. */
export function captureComfyGraphHistory(readGraph) {
    return {
        before: captureComfyHistoryMethod(readGraph(), 'beforeChange'),
        after: captureComfyHistoryMethod(readGraph(), 'afterChange'),
    };
}
/** Widget editors capture both methods before reading the field and finish every entered write. */
export function captureComfyGraphEdit(graph) {
    const before = graph?.beforeChange;
    const after = graph?.afterChange;
    if (typeof before !== 'function' || typeof after !== 'function')
        return (write) => write();
    return (write) => {
        before.call(graph);
        try {
            write();
        }
        finally {
            after.call(graph);
        }
    };
}
