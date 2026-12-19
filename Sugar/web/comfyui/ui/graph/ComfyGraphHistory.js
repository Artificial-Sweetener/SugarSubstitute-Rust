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
/**
 * Bracket one widget write in the graph's native history step.
 *
 * Both hooks are taken when the edit starts, before the editor reads the field, and that pair
 * opens and closes the step even if a hook is replaced during the write, so the step always
 * balances. A graph with no history hooks has no undo to keep and its write runs alone; a graph
 * offering only one of them cannot keep the step and the edit is refused before it changes anything.
 */
export function captureComfyGraphEdit(graph) {
    const before = graph?.beforeChange;
    const after = graph?.afterChange;
    const hasBefore = typeof before === 'function';
    const hasAfter = typeof after === 'function';
    if (!hasBefore && !hasAfter)
        return (write) => write();
    if (!hasBefore || !hasAfter)
        throw new TypeError('Comfy graph history is incomplete; the field was not changed.');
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
