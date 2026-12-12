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
/** Discover workflow sources only at graph boundaries and refresh cached labels in scope. */

import { comfySubgraphOutputs, comfySubgraphPortName } from '../../graph/ComfySubgraphPorts.js';
import { hasNativeGraphTopology } from '../../graph/ComfyGraphTopology.js';
import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import {
  hasNativeSubgraphOutputs,
  hasNativeNodeSubgraph,
  nativeNodeSubgraph,
} from '../../graph/ComfyNodeSubgraph.js';
import { getGraphNodes } from '../../graph/GraphQuery.js';
import { isRecord, type UnknownRecord } from '../../types/common.js';
import type { WorkflowSessionStore } from '../../execution/application/WorkflowSessionStore.js';
import type { WorkflowSessionContext } from '../../execution/domain/WorkflowSession.js';
import type { WorkflowOutputSource } from '../../execution/domain/WorkflowOutput.js';
import { decodeComfyWorkflowSources } from '../../execution/infrastructure/ComfyWorkflowSourceDecoder.js';
import { buildCubeOutputExecutionId } from '../../cube/execution/CubeOutputExecutionIdentity.js';
import { resolveCubeModelTitle } from '../../cube/CubeModelTitlePresentation.js';
import { cubeOutputCaption, presentCanvasSources } from '../application/CanvasSourceCaption.js';
import {
  NativeSubgraphChangeObserver,
  type NativeGraphChange,
} from '../../surface/NativeSubgraphChangeObserver.js';
import type { CanvasSourceInventory } from '../application/CanvasSourceInventory.js';
import { CanvasGraphSourceTopology } from './CanvasGraphSourceTopology.js';
import { readWorkflowSourceSavingPreferences } from '../../output_saving/ComfyWorkflowSavingPreferences.js';
import {
  outputPortLabel,
  resolveSourceSavingPreference,
  workflowSourceLabel,
  type SourceSavingPreference,
} from '../../output_saving/domain/SourceSavingPreferences.js';

interface AuthoredSource {
  readonly nodes: readonly UnknownRecord[];
  readonly source: WorkflowOutputSource;
  readonly output: { readonly port: UnknownRecord | null; readonly slot: number } | null;
}

/** Keep native node handles inside the adapter, never in catalog or application state. */
export class ComfyCanvasSourceInventory {
  readonly #observers: NativeSubgraphChangeObserver[] = [];
  readonly #authored = new Map<string, AuthoredSource>();
  readonly #topology = new Map<UnknownRecord, CanvasGraphSourceTopology>();
  readonly #listeners = new Set<() => void>();
  #context: WorkflowSessionContext | null = null;
  #stop: (() => void) | null = null;
  #disposed = false;
  #discoveries = 0;
  #metadataRefreshes = 0;

  /** Receive public root access explicitly rather than reading a host global. */
  constructor(
    private readonly sessions: WorkflowSessionStore,
    private readonly inventory: CanvasSourceInventory,
    private readonly root: () => unknown,
    private readonly logger: Pick<Console, 'error'>,
  ) {}

  /** Report explicit topology work separately from scoped labels without retaining graph history. */
  diagnostics() {
    return {
      discoveries: this.#discoveries,
      metadataRefreshes: this.#metadataRefreshes,
      graphs: this.#topology.size,
      sources: this.#authored.size,
    };
  }

  /** Return cached native source handles without rediscovering graph topology from presentation activity. */
  nativeSources(): readonly { readonly path: string; readonly node: UnknownRecord }[] {
    return [...this.#authored.values()].flatMap(({ source, nodes, output }) => {
      const node = nodes.at(-1);
      return node && !output ? [{ path: source.executionPath, node }] : [];
    });
  }

  /** Expose cached ordinary outputs without allowing cube-internal sinks to acquire separate saving policy. */
  savingSources(): readonly {
    readonly path: string;
    readonly node: UnknownRecord;
    readonly label: string;
  }[] {
    return [...this.#authored.values()].flatMap(({ source, nodes, output }) => {
      const node = nodes.at(-1);
      return node &&
        !output &&
        !nodes.some(
          (ancestor) =>
            isRecord(ancestor.properties) && ancestor.properties.sugarcubes_kind === 'cube',
        )
        ? [{ path: source.executionPath, node, label: source.label }]
        : [];
    });
  }

  /** Observe committed workflow activation and release cached handles during loading. */
  install(): void {
    if (this.#stop || this.#disposed) return;
    this.#stop = this.sessions.subscribe(() => this.#synchronize());
    this.#synchronize();
  }

  /** Subscribe to actual catalog membership or authored label changes. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Rebuild membership for an explicitly named exposure/topology lifecycle. */
  topologyChanged(): void {
    if (this.#context && !this.#disposed) this.#discover(this.#context);
  }

  /** Release every graph wrapper and handle when this integration ends. */
  dispose(): void {
    this.#disposed = true;
    this.#stop?.();
    this.#stop = null;
    this.#release();
    this.#context = null;
    this.#listeners.clear();
  }

  /** Keep only metadata for open sessions while active graph handles remain replaceable. */
  #synchronize(): void {
    const snapshot = this.sessions.read();
    const active = snapshot.active;
    if (
      active?.sessionId === this.#context?.sessionId &&
      active?.generation === this.#context?.generation
    )
      return;
    this.#release();
    this.#context = active;
    if (active) this.#discover(active);
    else this.#publish();
  }

  /** Serialize once and bind ordinary, nested and cube marker paths to native metadata. */
  #discover(context: WorkflowSessionContext): void {
    this.#discoveries++;
    this.#release();
    this.#context = context;
    try {
      const root = this.root();
      if (!isRecord(root) || typeof root.serialize !== 'function')
        throw new TypeError('Canvas workflow graph serialization is unavailable.');
      const sources = decodeComfyWorkflowSources(root.serialize.call(root));
      const declared = new Map(sources.map((source) => [source.executionPath, source]));
      const graphs = new Set<UnknownRecord>();
      const visit = (
        graph: UnknownRecord,
        prefix: readonly string[],
        ancestors: ReadonlySet<UnknownRecord>,
        chain: readonly UnknownRecord[],
      ): void => {
        if (prefix.length > 32 || ancestors.has(graph)) return;
        graphs.add(graph);
        const nodes = getGraphNodes(graph);
        for (const node of nodes) {
          if (
            !isRecord(node) ||
            (typeof comfyNodeId(node) !== 'string' && typeof comfyNodeId(node) !== 'number')
          )
            continue;
          const segments = [...prefix, String(comfyNodeId(node))];
          const path = segments.join(':');
          const nodes = [...chain, node];
          const source = declared.get(path);
          if (source) this.#authored.set(path, { source, nodes, output: null });
          if (!hasNativeNodeSubgraph(node)) continue;
          const outputs = hasNativeSubgraphOutputs(node)
            ? comfySubgraphOutputs(nativeNodeSubgraph(node))
            : [];
          outputs.forEach((output: unknown, slot: number) => {
            const marker = buildCubeOutputExecutionId(path, slot);
            const source = declared.get(marker);
            if (source)
              this.#authored.set(marker, {
                source,
                nodes,
                output: { port: isRecord(output) ? output : null, slot },
              });
          });
          visit(nativeNodeSubgraph(node), segments, new Set([...ancestors, graph]), nodes);
        }
      };
      visit(root, [], new Set(), []);
      const preferences = readWorkflowSourceSavingPreferences(root);
      // A source with no live node yet is still named by the Cube rule, from its saved facts.
      const presented = presentCanvasSources(sources).map((source) => {
        const authored = this.#authored.get(source.executionPath);
        if (!authored) return source;
        const next = sourceCaption(authored, preferences);
        this.#authored.set(source.executionPath, { ...authored, source: next });
        return next;
      });
      this.inventory.replace(context, presented);
      for (const graph of graphs) {
        this.#topology.set(graph, new CanvasGraphSourceTopology(graph));
        if (!hasNativeGraphTopology(graph)) continue;
        this.#observers.push(
          new NativeSubgraphChangeObserver(graph, (changes) =>
            this.#changed(context, graph, changes),
          ),
        );
      }
      this.#publish();
    } catch (error: unknown) {
      this.#release();
      this.inventory.replace(context, []);
      this.#publish();
      this.logger.error('[SugarCubes] Canvas source inventory failed', {
        sessionId: context.sessionId,
        generation: context.generation,
        error,
      });
    }
  }

  /** Discover only changed native membership/exposure facts; refresh labels from scoped cached handles. */
  #changed(
    context: WorkflowSessionContext,
    graph: UnknownRecord,
    changes: readonly NativeGraphChange[],
  ): void {
    if (this.#context !== context || this.#disposed) return;
    if (
      changes.some((change) => change.kind !== 'change') ||
      this.#topology.get(graph)?.changed()
    ) {
      this.#discover(context);
      return;
    }
    const targets = new Set(changes.map((change) => change.info));
    const preferences = readWorkflowSourceSavingPreferences(this.root());
    const changed: WorkflowOutputSource[] = [];
    for (const authored of this.#authored.values()) {
      if (
        !targets.has(undefined) &&
        !targets.has(null) &&
        !authored.nodes.some((node) => targets.has(node))
      )
        continue;
      const next = sourceCaption(authored, preferences);
      if (
        next.label !== authored.source.label ||
        next.breadcrumb.join('\0') !== authored.source.breadcrumb.join('\0')
      ) {
        changed.push(next);
        this.#authored.set(authored.source.executionPath, { ...authored, source: next });
      }
    }
    if (!changed.length) return;
    this.#metadataRefreshes++;
    this.inventory.refreshMetadata(context, changed);
    this.#publish();
  }

  /** Release old graph handles before any replacement is observed. */
  #release(): void {
    for (const observer of this.#observers.splice(0)) observer.dispose();
    this.#authored.clear();
    this.#topology.clear();
  }

  /** Publish metadata without allocating images or consulting execution state. */
  #publish(): void {
    for (const listener of this.#listeners) listener();
  }
}

/** Name Cube outputs after their source, retaining exact output names in multi-output captions and provenance. */
function sourceCaption(
  authored: AuthoredSource,
  preferences: ReadonlyMap<string, SourceSavingPreference>,
): WorkflowOutputSource {
  const path: string[] = [];
  const captions = authored.nodes.map((node) => {
    path.push(String(comfyNodeId(node)));
    const properties = isRecord(node.properties) ? node.properties : null;
    const preference =
      properties?.sugarcubes_kind === 'cube'
        ? undefined
        : resolveSourceSavingPreference(
            preferences.get(path.join(':')),
            properties?.sugarcubes_save_outputs,
            properties?.sugarcubes_output_label,
          );
    return workflowSourceLabel(
      preference,
      node.title,
      hasNativeNodeSubgraph(node) ? nativeNodeSubgraph(node).name : null,
      node.type,
    );
  });
  const node = authored.nodes.at(-1);
  const title = captions.at(-1) ?? authored.source.label;
  const breadcrumb = captions.slice(0, -1);
  if (!authored.output || !node) return { ...authored.source, label: title, breadcrumb };
  const properties = isRecord(node.properties) ? node.properties : null;
  const metadata = isRecord(properties?.sugarcubes_cube) ? properties.sugarcubes_cube : null;
  const outputs = hasNativeNodeSubgraph(node)
    ? comfySubgraphOutputs(nativeNodeSubgraph(node))
    : null;
  const { port, slot } = authored.output;
  const cube = {
    title,
    name: resolveCubeModelTitle({ targetModel: metadata?.target_model, title }).nameText,
    outputName: outputPortLabel(port ? comfySubgraphPortName(port) : null, slot),
    outputCount: Array.isArray(outputs) ? outputs.length : 1,
  };
  return { ...authored.source, cube, ...cubeOutputCaption(cube, breadcrumb) };
}
