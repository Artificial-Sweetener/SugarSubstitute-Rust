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
/** Coordinate SugarCubes graph-instance discovery and projection. */
import { optionallyRemoveNativeGraphItem } from './ComfyGraphTopology.js';
import { allocateGraphInstanceAliases } from './AliasAllocator.js';
import { getGraphGroups } from './GraphQuery.js';
import { getGroupSugarcubes, ensureGroupSerialization } from './GroupMetadata.js';
import { InstanceBuilder } from './InstanceBuilder.js';
import { InstanceGroupPresenter } from './InstanceGroupPresenter.js';
import { InstanceGroupReconciler } from './InstanceGroupReconciler.js';
/** Coordinate instance refresh scheduling, reconciliation, and presentation. */
export class InstanceManager {
    adapter;
    events;
    scheduler;
    instanceBuilder;
    reconciler;
    presenter;
    scheduled = false;
    disposed = false;
    /** Discard a queued refresh if a native workflow replaces this marker graph. */
    dispose() {
        this.disposed = true;
    }
    pendingForce = false;
    pendingGraph;
    /** The last reconciled signature of each graph; a newly loaded graph has none yet. */
    signatures = new WeakMap();
    constructor({ adapter, events = null, scheduler = null, instanceBuilder = null, requestDirtyRefresh = null, }) {
        this.adapter = adapter;
        this.events = events;
        this.scheduler = scheduler;
        this.instanceBuilder =
            instanceBuilder || new InstanceBuilder({ logger: adapter.getConsole?.() ?? null });
        this.reconciler = new InstanceGroupReconciler();
        this.presenter = new InstanceGroupPresenter({
            adapter,
            events,
            requestDirtyRefresh: typeof requestDirtyRefresh === 'function' ? requestDirtyRefresh : null,
        });
    }
    /** Install group serialization support required by managed instances. */
    setup() {
        ensureGroupSerialization(this.adapter);
    }
    /**
     * Schedule one coalesced graph-instance refresh of the graph requested last. A host can load a
     * workflow into a new graph before a refresh requested for the previous one runs.
     */
    scheduleRefresh({ graph, reason, force = false } = {}) {
        if (force)
            this.pendingForce = true;
        this.pendingGraph = graph ?? this.pendingGraph;
        if (this.scheduled)
            return;
        this.scheduled = true;
        this.scheduler?.raf?.(() => {
            if (this.disposed)
                return;
            const shouldForce = this.pendingForce;
            const pendingGraph = this.pendingGraph;
            this.scheduled = false;
            this.pendingForce = false;
            this.pendingGraph = undefined;
            this.refresh({ graph: pendingGraph, reason, force: shouldForce });
        });
    }
    /** Reconcile discovered Cube instances with their managed graph groups. */
    refresh({ graph, force = false } = {}) {
        if (!graph || !this.adapter.getLiteGraph?.()?.LGraphGroup)
            return;
        const groups = getGraphGroups(graph);
        const instances = this.instanceBuilder.build(graph);
        const signature = this.reconciler.buildSignature(instances, groups);
        if (!force && this.signatures.get(graph) === signature)
            return;
        this.signatures.set(graph, signature);
        const matches = this.reconciler.resolve(instances, groups);
        const aliases = allocateGraphInstanceAliases(matches);
        const appliedGroups = new Set();
        for (const { instance, group } of matches) {
            const applied = this.presenter.apply(instance, group, graph, aliases.get(instance.instanceId));
            if (applied)
                appliedGroups.add(applied);
        }
        for (const group of groups) {
            if (getGroupSugarcubes(group)?.managed && !appliedGroups.has(group)) {
                optionallyRemoveNativeGraphItem(graph, group);
            }
        }
        this.events?.emit?.('cube:instances:updated', {
            graph,
            instances: matches.map((match) => match.instance),
        });
    }
}
