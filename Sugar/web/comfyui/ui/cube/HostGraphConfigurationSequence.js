/** Release and rebind graph owners for each graph Comfy configures or presents. */
export class HostGraphConfigurationSequence {
    owners;
    #adopting = null;
    constructor(owners) {
        this.owners = owners;
    }
    /** Release the previous graph's owners before Comfy configures the next one. */
    begin = (graphData) => {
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
    finish = async (missingNodeTypes, app) => {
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
    async adoptPresented(app) {
        if (!app)
            return;
        const graph = app.graph;
        const pending = this.#adopting;
        if (pending && pending.graph === graph)
            return pending.done;
        if (!this.owners.boundElsewhere(graph))
            return;
        this.begin();
        const adoption = { graph, done: this.finish([], app) };
        this.#adopting = adoption;
        try {
            await adoption.done;
        }
        finally {
            if (this.#adopting === adoption)
                this.#adopting = null;
        }
    }
}
