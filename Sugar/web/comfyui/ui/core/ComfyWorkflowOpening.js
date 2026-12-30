import { optionalComfyGraphId } from '../graph/ComfyGraphIdentity.js';
import { isRecord } from '../types/common.js';
import { comfyExtensionManagerValue } from './ComfyExtensionManager.js';
import { activeComfyWorkflow, comfyWorkflowFiles, savedWorkflowPath, availableComfyWorkflowTitle, rawComfyWorkflowStore, rawComfyOpenWorkflows, } from './ComfyWorkflowStore.js';
import { parseComfyWorkflowDocument, restoreComfyWorkflowBaseline, savedComfyWorkflowBaseline, storedComfyWorkflowDocument, } from './ComfyTrackedDocument.js';
/** A new serialized document never takes the name of a saved workflow in Comfy's lookup. */
export function newComfyWorkflowTitle(app, title) {
    return availableComfyWorkflowTitle(workflowStore(app), title);
}
/** The path Comfy files a workflow of this title under. */
function temporaryWorkflowPath(title) {
    return 'workflows/' + title + '.json';
}
function workflowStore(app) {
    const manager = comfyExtensionManagerValue(app);
    const store = isRecord(manager) ? rawComfyWorkflowStore(manager) : null;
    return isRecord(store) ? store : null;
}
/** Load a saved graph into its own native tab and return the workflow ComfyUI opened for it. */
export async function openSerializedComfyWorkflow(app, graph, title) {
    if (!isRecord(graph) || Array.isArray(graph))
        throw new Error('The workflow has no graph.');
    return await openNewComfyDocument(app, graph, title, (_name, workflow) => workflow);
}
/** The shown tab, when it holds this very document as it was opened and nobody edited it since. */
function untouchedDocument(store, graph, title) {
    const shown = activeComfyWorkflow(store);
    if (!isRecord(shown) ||
        shown.isTemporary !== true ||
        shown.isModified === true ||
        shown.path !== temporaryWorkflowPath(title))
        return null;
    const [held, opened] = [storedComfyWorkflowDocument(shown), graph].map((document) => optionalComfyGraphId(document));
    return held === undefined || opened === undefined || held === opened ? shown : null;
}
/**
 * Open a workflow file's document in a tab of its own. A file opened again onto its own untouched
 * tab is loaded into that tab, as Comfy does by itself. Hosts without workflow tabs keep Comfy's
 * file handling.
 */
export async function openEmbeddedComfyWorkflow(app, graph, title, args, delegate, intent) {
    const store = workflowStore(app);
    if (!store)
        return await delegate();
    const [openSource, options] = args;
    const loading = {
        openSource,
        deferWarnings: isRecord(options) ? options.deferWarnings : undefined,
    };
    const shown = untouchedDocument(store, graph, title);
    if (!shown)
        return await openNewComfyDocument(app, graph, title, () => undefined, loading, intent);
    intent.requireCurrent();
    await load(app, graph, shown, loading);
    intent.opened(shown, () => workflowStore(app) === store && activeComfyWorkflow(store) === shown);
    return undefined;
}
/** Reserve one native workflow and retain its canonical store object across activation. */
export function reserveComfyWorkflow(store, graph, title) {
    const create = store.createNewTemporary;
    const lookup = store.getWorkflowByPath;
    const rows = rawComfyOpenWorkflows(store);
    if (!Array.isArray(rows) || typeof create !== 'function' || typeof lookup !== 'function')
        throw new Error('Comfy workflow creation is unavailable.');
    const name = availableComfyWorkflowTitle(store, title);
    const path = temporaryWorkflowPath(name);
    const allocated = Reflect.apply(create, store, [name + '.json', graph]);
    const find = () => Reflect.apply(lookup, store, [path]);
    const owned = find();
    if (!isRecord(allocated) ||
        allocated.path !== path ||
        !isRecord(owned) ||
        owned.path !== path ||
        owned.isTemporary !== true ||
        rows.includes(owned) ||
        typeof owned.content !== 'string' ||
        owned.content !== allocated.content)
        throw new Error('Comfy did not allocate the new workflow.');
    return { owned, name, path, find };
}
/** Reserve the document synchronously. Pinia exposes one proxy for the allocator's raw result. */
export async function openNewComfyDocument(app, graph, title, build, options, intent) {
    intent?.requireCurrent();
    const store = workflowStore(app);
    const close = store?.closeWorkflow;
    if (!store ||
        typeof close !== 'function' ||
        !isRecord(app) ||
        typeof app.loadGraphData !== 'function')
        throw new Error('Comfy workflow creation is unavailable.');
    const previous = activeComfyWorkflow(store);
    const { owned, name, path, find } = reserveComfyWorkflow(store, graph, title);
    const current = () => workflowStore(app) === store &&
        find() === owned &&
        owned.path === path &&
        owned.isTemporary === true;
    let activated = false;
    try {
        const document = parseComfyWorkflowDocument(owned.content);
        if (!document || !current())
            throw new Error('The allocated workflow is unavailable.');
        await load(app, document, owned, options);
        const open = rawComfyOpenWorkflows(store);
        if (!current() ||
            !Array.isArray(open) ||
            !open.includes(owned) ||
            activeComfyWorkflow(store) !== owned)
            throw new Error('Comfy did not open the new workflow.');
        activated = true;
        intent?.requireCurrent();
        const result = build(name, owned);
        intent?.opened(owned, () => current() && activeComfyWorkflow(store) === owned);
        return result;
    }
    catch (error) {
        if (!current() || owned.isModified === true)
            throw error;
        try {
            const active = activeComfyWorkflow(store);
            await Reflect.apply(close, store, [owned]);
            const remaining = rawComfyOpenWorkflows(store);
            const selected = activeComfyWorkflow(store);
            if (workflowStore(app) === store &&
                isRecord(previous) &&
                Array.isArray(remaining) &&
                remaining.includes(previous) &&
                (active === owned || (!activated && active === previous)) &&
                (selected === owned || selected === previous || selected == null))
                await activateStoredComfyWorkflow(app, previous);
        }
        catch (rollback) {
            throw new AggregateError([error, rollback], 'Workflow import and tab rollback failed.');
        }
        throw error;
    }
}
/** Activate the exact tab and restore its original saved baseline after native configuration. */
export async function activateStoredComfyWorkflow(app, workflow) {
    const graph = storedComfyWorkflowDocument(workflow);
    if (!graph)
        throw new Error('The restored workflow holds no document.');
    const baseline = savedComfyWorkflowBaseline(workflow);
    const dirty = workflow.isModified === true;
    const store = workflowStore(app);
    const path = workflow.path;
    await load(app, graph, workflow);
    if (!store ||
        workflowStore(app) !== store ||
        activeComfyWorkflow(store) !== workflow ||
        workflow.path !== path)
        throw new Error('Comfy did not activate the selected workflow.');
    if (baseline)
        restoreComfyWorkflowBaseline(workflow, baseline, dirty);
}
async function load(app, graph, destination, options) {
    const method = isRecord(app) ? app.loadGraphData : null;
    if (typeof method !== 'function' || !isRecord(graph) || Array.isArray(graph))
        throw new Error('Comfy workflow loading is unavailable.');
    await Reflect.apply(method, app, [graph, true, true, destination, ...(options ? [options] : [])]);
}
/** Ask the host for the document only when it does not already hold an editable copy. */
export async function loadComfyWorkflowFile(workflow) {
    if (workflow.isLoaded === true)
        return;
    if (typeof workflow.load !== 'function')
        throw new Error('This workflow cannot be loaded.');
    await Reflect.apply(workflow.load, workflow, []);
}
/** List and activate the very same Comfy documents used for desktop restoration. */
export class ComfyWorkflowLibrary {
    app;
    #generation = 0;
    constructor(app) {
        this.app = app;
    }
    #store() {
        const store = workflowStore(this.app);
        if (!store)
            throw new Error('Saved workflows are unavailable.');
        return store;
    }
    paths() {
        const entries = comfyWorkflowFiles(this.#store());
        if (!entries)
            throw new Error('Saved workflows are unavailable.');
        return entries
            .map(savedWorkflowPath)
            .filter((path) => !!path)
            .sort((a, b) => a.localeCompare(b));
    }
    /** Load closed files once. Never reload a dirty tab or activate a file replaced during loading. */
    async open(path) {
        const store = this.#store();
        const previous = activeComfyWorkflow(store);
        const generation = ++this.#generation;
        const find = () => {
            const candidates = comfyWorkflowFiles(store)?.filter((row) => savedWorkflowPath(row) === path);
            return candidates?.length === 1 ? candidates[0] : undefined;
        };
        const workflow = find();
        if (!isRecord(workflow))
            throw new Error('This workflow is no longer available.');
        if (previous === workflow)
            return;
        await loadComfyWorkflowFile(workflow);
        if (generation !== this.#generation ||
            this.#store() !== store ||
            activeComfyWorkflow(store) !== previous ||
            find() !== workflow)
            throw new Error('The workflow selection changed. Choose the file again.');
        await activateStoredComfyWorkflow(this.app, workflow);
        if (activeComfyWorkflow(store) !== workflow)
            throw new Error('Comfy did not open this workflow.');
    }
}
