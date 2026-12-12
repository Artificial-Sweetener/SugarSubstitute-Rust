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
/** Sequence every graph owner around Comfy configuring a graph or presenting a retained one. */
import type { SugarCubesHostApp } from '../types/extension.js';

/** An owner that releases its graph before configuration and binds the next one after it. */
interface GraphConfigurationParticipant {
  beforeConfigureGraph(): void;
  afterConfigureGraph(): void | Promise<void>;
}

/** The graph owners in the order their configuration depends on. */
export interface HostGraphConfigurationOwners {
  canvasInputs: GraphConfigurationParticipant;
  history: { setConfiguring(configuring: boolean): void };
  relations: GraphConfigurationParticipant;
  masonry: GraphConfigurationParticipant;
  canvas: GraphConfigurationParticipant;
  picker: { closeAddMenu(): void };
  lifecycle: {
    beforeConfigureGraph(graphData?: unknown): void;
    afterConfigureGraph(missingNodeTypes: unknown[], app: Pick<SugarCubesHostApp, 'graph'>): void;
  };
  /** Whether the Cube runtime was built for a root graph other than the given one. */
  boundElsewhere(rootGraph: unknown): boolean;
}

/** Release and rebind graph owners for each graph Comfy configures or presents. */
export class HostGraphConfigurationSequence {
  #adopting: { graph: unknown; done: Promise<void> } | null = null;

  constructor(private readonly owners: HostGraphConfigurationOwners) {}

  /** Release the previous graph's owners before Comfy configures the next one. */
  readonly begin = (graphData?: unknown): void => {
    const owners = this.owners;
    owners.canvasInputs.beforeConfigureGraph();
    owners.history.setConfiguring(true);
    owners.relations.beforeConfigureGraph();
    owners.masonry.beforeConfigureGraph();
    owners.canvas.beforeConfigureGraph();
    owners.picker.closeAddMenu();
    owners.lifecycle.beforeConfigureGraph(graphData);
  };

  /** Bind every graph owner to the graph Comfy has just configured or presented. */
  readonly finish = async (
    missingNodeTypes: unknown[],
    app: Pick<SugarCubesHostApp, 'graph'>,
  ): Promise<void> => {
    const owners = this.owners;
    owners.lifecycle.afterConfigureGraph(missingNodeTypes, app);
    void owners.canvas.afterConfigureGraph();
    void owners.masonry.afterConfigureGraph();
    void owners.relations.afterConfigureGraph();
    await owners.canvasInputs.afterConfigureGraph();
    owners.history.setConfiguring(false);
  };

  /**
   * Adopt a root graph Comfy presents without configuring it. A Comfy that keeps each open
   * workflow's root graph shows a retained one again on switching back; SugarCubes binds to it
   * as configuration would, and does nothing when it is already bound to that graph.
   */
  async adoptPresented(app: Pick<SugarCubesHostApp, 'graph'> | null): Promise<void> {
    if (!app) return;
    const graph = app.graph;
    const pending = this.#adopting;
    if (pending && pending.graph === graph) return pending.done;
    if (!this.owners.boundElsewhere(graph)) return;
    this.begin();
    const adoption = { graph, done: this.finish([], app) };
    this.#adopting = adoption;
    try {
      await adoption.done;
    } finally {
      if (this.#adopting === adoption) this.#adopting = null;
    }
  }
}
