import { closestComfyHeaderNodeId } from '../core/ComfyNodeCardLandmarks.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph } from '../graph/ComfyNodeSubgraph.js';
/** Guard the stable native title editor rather than changing Subgraph structural identity. */
export class CubeInstanceRenameGuard {
    #document;
    #canvas;
    #nodes;
    #contexts;
    #sessions = new Map();
    #handleFocusIn;
    #handleFocusOut;
    #handleKeydown;
    /** Bind both renderer title editors through Comfy's shared stable test id. */
    constructor(options) {
        this.#document = options.document;
        this.#canvas = options.canvas;
        this.#nodes = options.nodes;
        this.#contexts = options.contexts;
        this.#handleFocusIn = (event) => this.#onFocusIn(event);
        this.#handleFocusOut = (event) => this.#onFocusOut(event);
        this.#handleKeydown = (event) => this.#onKeydown(event);
    }
    /** Observe title-edit commits before renderer-specific handlers synchronize names. */
    install() {
        this.#document.addEventListener('focusin', this.#handleFocusIn, true);
        this.#document.addEventListener('focusout', this.#handleFocusOut, true);
        this.#document.addEventListener('keydown', this.#handleKeydown, true);
    }
    /** Release listeners and preserve any definition involved in an active edit. */
    dispose() {
        this.#document.removeEventListener('focusin', this.#handleFocusIn, true);
        this.#document.removeEventListener('focusout', this.#handleFocusOut, true);
        this.#document.removeEventListener('keydown', this.#handleKeydown, true);
        for (const session of this.#sessions.values())
            this.#restore(session);
        this.#sessions.clear();
    }
    /** Snapshot shared definition identity when a Cube instance title editor opens. */
    #onFocusIn(event) {
        const input = titleInput(event.target);
        if (!input || this.#sessions.has(input))
            return;
        const node = this.#resolveNode(input);
        if (!node)
            return;
        this.#sessions.set(input, {
            node,
            definitionName: nativeNodeSubgraph(node).name,
            instanceTitle: node.title,
            restoreTimer: null,
        });
    }
    /** Restore after blur-driven commits finish propagating through Vue. */
    #onFocusOut(event) {
        const input = titleInput(event.target);
        const session = input ? this.#sessions.get(input) : undefined;
        if (!input || !session)
            return;
        this.#scheduleRestore(input, session);
    }
    /** Restore after keyboard commits even when the host removes the input before blur. */
    #onKeydown(event) {
        if (event.key !== 'Enter')
            return;
        const input = titleInput(event.target);
        const session = input ? this.#sessions.get(input) : undefined;
        if (!input || !session)
            return;
        this.#scheduleRestore(input, session);
    }
    /** Restore after Vue and the native subgraph store finish the same commit turn. */
    #scheduleRestore(input, session) {
        if (session.restoreTimer !== null)
            return;
        const view = this.#document.defaultView;
        if (!view) {
            queueMicrotask(() => {
                this.#restore(session);
                this.#sessions.delete(input);
            });
            return;
        }
        session.restoreTimer = view.setTimeout(() => {
            this.#restore(session);
            this.#sessions.delete(input);
        }, 0);
    }
    /** Resolve Nodes 2.0 by header id and Nodes 1.0 by the authoritative selection. */
    #resolveNode(input) {
        const headerId = closestComfyHeaderNodeId(input);
        if (headerId) {
            return this.#nodes.list().find((node) => String(comfyNodeId(node)) === headerId) ?? null;
        }
        const selection = this.#contexts.resolveSelection(this.#canvas);
        return selection.cubeNodes.length === 1 && selection.ordinarySubgraphNodes.length === 0
            ? (selection.cubeNodes[0] ?? null)
            : null;
    }
    /** Undo only Comfy's definition-name coupling and retain the local title change. */
    #restore(session) {
        const view = this.#document.defaultView;
        if (view && session.restoreTimer !== null)
            view.clearTimeout(session.restoreTimer);
        session.restoreTimer = null;
        if (nativeNodeSubgraph(session.node).name !== session.definitionName) {
            nativeNodeSubgraph(session.node).name = session.definitionName;
        }
        if (session.node.title !== session.instanceTitle)
            this.#nodes.changed(session.node);
    }
}
/** Narrow event targets to Comfy's shared title input contract. */
function titleInput(value) {
    return value instanceof HTMLInputElement && value.dataset.testid === 'node-title-input'
        ? value
        : null;
}
