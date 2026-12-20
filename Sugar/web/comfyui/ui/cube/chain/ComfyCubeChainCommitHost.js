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
/** Apply one Cube chain change to the Comfy graph in a single undoable step, or not at all. */
import { comfyNodeTitle } from '../../graph/ComfyNodeTitle.js';
import { comfyNodeInputs } from '../../graph/ComfyNodeSockets.js';
import { optionalComfySocketLink } from '../../graph/ComfySocketLinks.js';
import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { readNativeCubePosition } from '../graph/NativeCubePositions.js';
import { comfyNodePosition, restoreNativeCubePosition, writeNativeCubePosition, } from '../../graph/ComfyNodePosition.js';
import { captureNativeCubeConnections, readNativeCubeConnection, restoreNativeCubeConnections, } from '../graph/NativeCubeConnections.js';
import { readInstanceId } from '../node/CubeNodeCatalog.js';
function requireInputDisconnect(node) {
    if (!('disconnectInput' in node) || typeof node.disconnectInput !== 'function')
        throw new TypeError('The Cube cannot disconnect an input.');
    return node.disconnectInput;
}
function disconnectInput(node, slot) {
    Reflect.apply(requireInputDisconnect(node), node, [slot]);
}
/** Keep construction, removal, geometry, wiring and their compensation at one host boundary. */
export class ComfyCubeChainCommitHost {
    #options;
    /** Bind the root graph, Cube inventory, history and construction owners. */
    constructor(options) {
        this.#options = options;
    }
    /** Apply the whole change and return the Cubes it added, or restore everything and throw. */
    commit(change) {
        const { graph, nodes, construction, definitions, history } = this.#options;
        const original = nodes.list();
        const byInstance = new Map(original.map((node) => [readInstanceId(node), node]));
        const removed = change.removals.map((id) => {
            const node = byInstance.get(id);
            if (!node)
                throw new Error('A Cube to remove is no longer in the workflow.');
            return node;
        });
        const positions = new Map(original.map((node) => [node, readNativeCubePosition(comfyNodePosition(node))]));
        if (isUnchanged(change, byInstance))
            return [];
        if (removed.length || change.creations.length || change.additions.length)
            graph.assertReversibleTopology();
        for (const link of [...change.links.remove, ...change.links.add]) {
            const target = byInstance.get(link.targetInstance);
            if (target)
                requireInputDisconnect(target);
        }
        const severed = captureNativeCubeConnections(graph, removed);
        const staged = [];
        const inserted = [];
        const unlinked = [];
        const linked = [];
        history.beforeChange();
        try {
            nodes.batch(() => {
                try {
                    for (const creation of change.creations) {
                        const owned = definitions.stage(creation.payload);
                        let constructed;
                        try {
                            constructed = construction.construct(owned.payload, {
                                instanceId: creation.instanceId,
                                instanceAlias: creation.alias,
                                position: [...(change.positions.get(creation.instanceId) ?? [0, 0])],
                                size: [...creation.size],
                            });
                        }
                        catch (error) {
                            try {
                                definitions.discard(owned);
                            }
                            catch (failure) {
                                throw new AggregateError([error, failure], 'Cube construction failed and its definitions could not be cleaned up.');
                            }
                            throw error;
                        }
                        staged.push({ definitions: owned, constructed });
                        if (graph.getNodeById(comfyNodeId(constructed.node)))
                            throw new Error('A new Cube’s native node id is already in use.');
                        byInstance.set(creation.instanceId, constructed.node);
                    }
                    for (const node of [
                        ...staged.map(({ constructed }) => constructed.node),
                        ...change.additions.map((addition) => addition.node),
                    ]) {
                        inserted.push(node);
                        graph.add(node);
                        nodes.add(node);
                        byInstance.set(readInstanceId(node), node);
                    }
                    for (const node of removed) {
                        graph.remove(node);
                        nodes.remove(readInstanceId(node));
                    }
                    for (const [instanceId, position] of change.positions) {
                        const node = byInstance.get(instanceId);
                        if (!node)
                            throw new Error('A Cube to place is no longer in the workflow.');
                        writeNativeCubePosition(node, position);
                    }
                    for (const link of change.links.remove) {
                        const target = requireNode(byInstance, link.targetInstance);
                        const id = optionalComfySocketLink(comfyNodeInputs(target)[link.targetSlot]);
                        if (id === null || id === undefined)
                            continue;
                        unlinked.push(readNativeCubeConnection(graph, id));
                        disconnectInput(target, link.targetSlot);
                    }
                    for (const link of change.links.add) {
                        const source = requireNode(byInstance, link.sourceInstance);
                        const target = requireNode(byInstance, link.targetInstance);
                        source.connect(link.sourceSlot, target, link.targetSlot);
                        const id = optionalComfySocketLink(comfyNodeInputs(target)[link.targetSlot]);
                        if (id === null || id === undefined)
                            throw new Error(`${comfyNodeTitle(target) ?? 'A Cube'} could not be wired.`);
                        linked.push(readNativeCubeConnection(graph, id));
                    }
                    this.#options.reconcile();
                    this.#options.announce();
                    const first = inserted[0] ?? original[0];
                    if (first)
                        nodes.changed(first);
                }
                catch (error) {
                    compensate(error, [
                        ...linked.map((connection) => () => disconnectInput(connection.target, connection.targetSlot)),
                        () => restoreNativeCubeConnections(graph, unlinked),
                        ...[...inserted].reverse().map((node) => () => {
                            if (graph.getNodeById(comfyNodeId(node)) === node)
                                graph.remove(node);
                            nodes.remove(readInstanceId(node));
                        }),
                        ...removed.map((node) => () => {
                            if (graph.getNodeById(comfyNodeId(node)) !== node)
                                graph.add(node);
                            nodes.add(node);
                        }),
                        () => graph.releaseDefinitions(inserted),
                        ...[...positions].map(([node, position]) => () => restoreNativeCubePosition(node, position)),
                        () => restoreNativeCubeConnections(graph, severed),
                        ...[...staged]
                            .reverse()
                            .flatMap((item) => [
                            () => construction.discard(item.constructed),
                            () => definitions.discard(item.definitions),
                        ]),
                    ]);
                }
            });
            graph.releaseDefinitions(removed);
        }
        finally {
            try {
                history.setDirtyCanvas(true, true);
            }
            finally {
                history.afterChange();
            }
        }
        return inserted;
    }
}
/** A change that adds, removes and rewires nothing and leaves every Cube where it is. */
function isUnchanged(change, nodes) {
    return (!change.creations.length &&
        !change.additions.length &&
        !change.removals.length &&
        !change.links.remove.length &&
        !change.links.add.length &&
        [...change.positions].every(([id, position]) => {
            const node = nodes.get(id);
            const now = node ? readNativeCubePosition(comfyNodePosition(node)) : null;
            return now !== null && now[0] === position[0] && now[1] === position[1];
        }));
}
/** Resolve one Cube of the change by instance id. */
function requireNode(nodes, instanceId) {
    const node = nodes.get(instanceId);
    if (!node)
        throw new Error('A Cube to wire is no longer in the workflow.');
    return node;
}
/** Undo every step that ran, then rethrow the failure with any undo that failed beside it. */
function compensate(error, steps) {
    const failures = [];
    for (const step of steps) {
        try {
            step();
        }
        catch (failure) {
            failures.push(failure);
        }
    }
    if (failures.length)
        throw new AggregateError([error, ...failures], 'A Cube change failed and could not be fully undone.');
    throw error;
}
