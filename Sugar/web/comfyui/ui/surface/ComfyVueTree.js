//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
/** Traverse Comfy's mounted Vue tree through a guarded adapter boundary. */
import { mountedVueComponent } from './ComfyMountedComponent.js';
import { comfyVueComponent, matchesComfyVueComponent, matchesComfyVueComponentSet, } from '../core/ComfyVueComponents.js';
import { mountedVueTree, mountedVueParent, mountedVueApplication, vueMountById, } from '../core/ComfyVueMount.js';
import { COMFY_GRAPH_CANVAS } from '../core/ComfyGraphContainer.js';
import { isRecord } from '../types/common.js';
/** Resolve a native node through its own component ancestry instead of walking the application tree. */
export function findMountedNodeVNode(root) {
    let candidate = mountedVueParent(root);
    const visited = new Set();
    while (isRecord(candidate) && !visited.has(candidate)) {
        visited.add(candidate);
        const vnode = isRecord(candidate.vnode) ? candidate.vnode : null;
        const type = isRecord(vnode?.type) ? vnode.type : null;
        if (matchesComfyVueComponent(type, comfyVueComponent.graphNode))
            return vnode;
        candidate = candidate.parent;
    }
    return null;
}
/** Resolve exact production card mounts when Vue omits development-only component ancestry. */
export function findNativeNodeVNode(root) {
    return new ComfyNodeVNodeIndex().resolve(root);
}
/**
 * Resolve native node components for one coalesced batch of node roots.
 *
 * Production Vue records no element-to-component back reference, so graph nodes can only be
 * reached from their render container. Projected cards are their own containers and are searched
 * alone. Graph nodes share the application container: its tree is indexed at most once per batch,
 * and the walk stops at every node component, so each node's subtree is visited only when that
 * node's own fields are read.
 */
export class ComfyNodeVNodeIndex {
    #application = null;
    /** Return the exact LGraphNode component VNode rendering one `.lg-node` root. */
    resolve(root) {
        const direct = findMountedNodeVNode(root);
        if (direct)
            return direct;
        const card = root.closest('.sugarcubes-native-node-card');
        if (card)
            return indexNodeVNodes(mountedVueTree(card)).get(root) ?? null;
        this.#application ??= indexNodeVNodes(mountedVueTree(vueMountById(root.ownerDocument) ?? {}));
        return this.#application.get(root) ?? null;
    }
}
/** Map each mounted node component by its root element without descending into node subtrees. */
function indexNodeVNodes(value) {
    const nodes = new Map();
    const ambiguous = new Set();
    const desired = new Set([comfyVueComponent.graphNode]);
    for (const candidate of mountedVueNodes(value, (vnode) => hasVueComponentName(vnode, desired))) {
        if (!hasVueComponentName(candidate, desired))
            continue;
        const element = resolveVueElement(candidate);
        if (!element || ambiguous.has(element))
            continue;
        if (nodes.has(element)) {
            nodes.delete(element);
            ambiguous.add(element);
        }
        else
            nodes.set(element, candidate);
    }
    return nodes;
}
/** Retain the mounted component's current subtree for callers inspecting several fields. */
export function mountedComponentSubtree(component) {
    return isRecord(component?.subTree) ? component.subTree : {};
}
/** Read the element currently held by a mounted or direct VNode. */
export function vueTreeElement(tree) {
    return tree.el;
}
function nativeHtmlElement(tree) {
    const element = vueTreeElement(tree);
    if (element instanceof HTMLElement)
        return element;
    return element instanceof Node ? fragmentElement(tree, element) : null;
}
/**
 * Read the first element of a fragment root, such as a component whose root is a tooltip.
 *
 * Vue gives a fragment an empty text node as its element and a closing anchor; the fragment's
 * own nodes lie between the two.
 */
function fragmentElement(tree, start) {
    const end = fragmentEnd(tree, start);
    if (!end)
        return null;
    for (let node = start.nextSibling; node && node !== end; node = node.nextSibling)
        if (node instanceof HTMLElement)
            return node;
    return null;
}
/** Follow component roots down to the fragment that owns this start anchor. */
function fragmentEnd(tree, start) {
    const visited = new Set();
    for (let current = tree; isRecord(current) && !visited.has(current);) {
        visited.add(current);
        if (current.el !== start)
            return null;
        if (current.anchor instanceof Node)
            return current.anchor;
        current = mountedVueComponent(current, null)?.subTree;
    }
    return null;
}
/** Read only the element rendered by the component's subtree. */
export function resolveVueComponentElement(vnode) {
    const component = vnode == null ? null : mountedVueComponent(vnode, null);
    return nativeHtmlElement(mountedComponentSubtree(component));
}
/** Accept a direct VNode element when the mounted subtree has no native element. */
export function resolveVueElement(vnode) {
    return resolveVueComponentElement(vnode) ?? nativeHtmlElement(vnode);
}
/** Resolve Comfy's mounted Vue application context independently of graph contents. */
export function findComfyVueAppContext(root) {
    const rootRecord = isRecord(root) ? root : {};
    const app = isRecord(mountedVueApplication(rootRecord))
        ? mountedVueApplication(rootRecord)
        : null;
    return isRecord(app?._context) ? app._context : null;
}
/**
 * Resolve what Comfy's graph canvas provides to the node cards it mounts.
 *
 * Comfy 1.57 supplies its tooltip context from a provider component around the application, not
 * from the application context, so a card rendered on its own needs its real parent's provisions.
 * The page around the canvas grows without limit, with every open toast and dialog, so only what
 * holds the canvas element is walked.
 */
export function findComfyNodeCardProvisions(root) {
    const context = findComfyVueAppContext(root);
    const canvas = root.querySelector(COMFY_GRAPH_CANVAS);
    if (!context || !canvas)
        return null;
    return (uniqueMountedBinding(root, context, comfyVueComponent.graphCanvas, (_type, instance) => (isRecord(instance.provides) ? instance.provides : null), canvas) ?? null);
}
/**
 * Resolve a binding only after inspecting the complete scope: the whole root, or the part of it
 * holding one element. Repeated mounts can share a component definition. Distinct definitions or
 * providers are ambiguous.
 */
export function uniqueMountedBinding(root, context, name, select, holding) {
    const names = new Set([name]);
    const matches = (node) => hasVueComponentName(node, names);
    const isLeaf = (node) => matches(node) || (!!holding && rendersElsewhere(node, holding));
    let result;
    for (const node of mountedVueNodes(mountedVueTree(root), isLeaf)) {
        if (!matches(node))
            continue;
        const instance = mountedVueComponent(node, null);
        const type = node.type;
        if (!instance ||
            !isRecord(type) ||
            instance.type !== type ||
            instance.vnode !== node ||
            instance.appContext !== context ||
            instance.isMounted !== true ||
            instance.isUnmounted !== false)
            return null;
        const element = resolveVueComponentElement(node);
        if (!element || !root.contains(element) || element.ownerDocument !== root.ownerDocument)
            return null;
        const value = select(type, instance, element);
        if (!value || (result && result !== value))
            return null;
        result = value;
    }
    return result;
}
/** Whether a VNode is an element that does not hold the given one; a component defers to its tree. */
function rendersElsewhere(node, held) {
    return node.el instanceof Element && !mountedVueComponent(node, null) && !node.el.contains(held);
}
/** Visit each mounted VNode once and return the requested component VNode. */
export function findVueComponent(value, name) {
    const desired = new Set([name]);
    for (const candidate of mountedVueNodes(value))
        if (hasVueComponentName(candidate, desired))
            return candidate;
    return null;
}
/** Visit each mounted VNode once and return every requested component VNode. */
export function findVueComponents(value, names) {
    const desired = new Set(typeof names === 'string' ? [names] : names);
    const matches = [];
    for (const candidate of mountedVueNodes(value))
        if (hasVueComponentName(candidate, desired))
            matches.push(candidate);
    return matches;
}
/** Read the component's published name without invoking its render code. */
function hasVueComponentName(candidate, desired) {
    const value = candidate.type;
    if (!isRecord(value))
        return false;
    return matchesComfyVueComponentSet(value, desired);
}
/** Share one cycle-safe traversal between early lookup and batched type discovery. */
function* mountedVueNodes(value, isLeaf = () => false) {
    const pending = [value];
    const visited = new Set();
    while (pending.length > 0) {
        const candidate = pending.pop();
        if (!isRecord(candidate) || visited.has(candidate))
            continue;
        visited.add(candidate);
        yield candidate;
        if (!isLeaf(candidate))
            enqueueVueChildren(candidate, pending);
    }
}
/** Add known Vue tree edges without invoking slots or component code. */
function enqueueVueChildren(vnode, pending) {
    const component = mountedVueComponent(vnode, null);
    if (component) {
        pending.push(component.subTree, component.vnode);
    }
    for (const children of [vnode.children, vnode.dynamicChildren])
        if (Array.isArray(children))
            for (const child of children)
                pending.push(child);
    pending.push(vnode.ssContent, vnode.ssFallback);
    const suspense = isRecord(vnode.suspense) ? vnode.suspense : null;
    if (suspense)
        pending.push(suspense.activeBranch, suspense.pendingBranch);
}
/** Suspend only the effects of a detached card, never the surrounding graph or app. */
export function pauseCardEffects(root) {
    const scopes = new Map();
    for (const vnode of mountedVueNodes(root)) {
        const scope = mountedVueComponent(vnode, null)?.scope;
        if (!isRecord(scope) ||
            scopes.has(scope) ||
            typeof scope.pause !== 'function' ||
            typeof scope.resume !== 'function')
            continue;
        const resume = scope.resume;
        scope.pause();
        scopes.set(scope, () => resume.call(scope));
    }
    return () => {
        for (const resume of scopes.values())
            resume();
        scopes.clear();
    };
}
