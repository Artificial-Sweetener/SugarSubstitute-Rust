/** Release and rebind graph owners for each graph Comfy configures or presents. */
export class HostGraphConfigurationSequence {
    owners;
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
        if (!app || !this.owners.boundElsewhere(app.graph))
            return;
        this.begin();
        await this.finish([], app);
    }
}
