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
/** Reach the user's projects folder and workflow tabs through Comfy's own services. */
import { requireComfyGraphPrompt } from '../../core/ComfyGraphPrompt.js';
import { ComfyUserFileTransport } from '../../core/user_files/ComfyUserFileTransport.js';
import { rollbackComfyWorkflowOpen } from '../../core/ComfyWorkflowOpening.js';
import { comfyCommandIds } from '../../core/ComfyCommandIds.js';
import { comfyInputImageUpload } from '../../core/ComfyInputImageUpload.js';
import { comfyWorkflowTracker } from '../../core/ComfyTrackedWorkflow.js';
import { comfyFileViewPath } from '../../core/ComfyFileView.js';
import { comfyExtensionManagerValue } from '../../core/ComfyExtensionManager.js';
import { activeComfyWorkflow, availableComfyWorkflowTitle, rawComfyOpenWorkflows, rawComfyWorkflowStore, } from '../../core/ComfyWorkflowStore.js';
import { isRecord } from '../../types/common.js';
import { maskLeaf, PROJECTS_FOLDER } from '../domain/ProjectScript.js';
/** List, read, write and move project files through Comfy's per-user file storage. */
export class ComfyProjectFiles extends ComfyUserFileTransport {
    /** Bind the host's configured backend fetch. */
    constructor(fetchApi) {
        super(fetchApi, PROJECTS_FOLDER, 30_000);
    }
    async list() {
        return this.listUserFiles(async (response) => {
            if (response.status === 404)
                return [];
            if (!response.ok)
                throw new Error(`The projects folder could not be listed (${String(response.status)}).`);
            const entries = await response.json();
            if (!Array.isArray(entries))
                throw new Error('The projects folder listing is invalid.');
            return entries.flatMap((entry) => isRecord(entry) && typeof entry.path === 'string' && entry.path
                ? [{ path: entry.path, modified: time(entry.modified), created: time(entry.created) }]
                : []);
        });
    }
    async read(path) {
        return this.readFile(path, async (response) => {
            if (response.status === 404)
                return null;
            if (!response.ok)
                throw new Error(`The project file could not be read (${String(response.status)}).`);
            return await response.text();
        });
    }
    async write(path, text) {
        const response = await this.writeFile(path, text, 'text/plain; charset=utf-8', true);
        if (!response.ok)
            throw new Error(`The project file could not be written (${String(response.status)}).`);
    }
    async readBytes(path) {
        return this.readFile(path, async (response) => {
            if (response.status === 404)
                return null;
            if (!response.ok)
                throw new Error(`The project file could not be read (${String(response.status)}).`);
            return await response.blob();
        });
    }
    async writeBytes(path, bytes) {
        const response = await this.writeFile(path, bytes, 'application/octet-stream', true);
        if (!response.ok)
            throw new Error(`The project file could not be written (${String(response.status)}).`);
    }
    async move(from, to) {
        const response = await this.moveFile(from, to);
        if (response.status === 409)
            return 'exists';
        if (response.status === 404)
            return 'missing';
        if (!response.ok)
            throw new Error(`The project file could not be moved (${String(response.status)}).`);
        return 'moved';
    }
}
/** Put masks into, and read them from, the input folder Comfy's loaders read. */
export class ComfyProjectMaskInputs {
    fetchApi;
    /** Bind the host's configured backend fetch. */
    constructor(fetchApi) {
        this.fetchApi = fetchApi;
    }
    async put(inputName, bytes) {
        const path = inputName.replaceAll('\\', '/');
        const request = comfyInputImageUpload(bytes, maskLeaf(path), path.slice(0, Math.max(0, path.lastIndexOf('/'))), 'replace-project-mask');
        const response = await this.fetchApi(...request);
        if (!response.ok)
            throw new Error(`A project mask could not be made loadable (${String(response.status)}).`);
    }
    async get(inputName) {
        const path = inputName.replaceAll('\\', '/');
        const response = await this.fetchApi(comfyFileViewPath({
            filename: maskLeaf(path),
            subfolder: path.slice(0, Math.max(0, path.lastIndexOf('/'))),
            type: 'input',
        }));
        if (response.status === 404 || response.status === 400)
            return null;
        if (!response.ok)
            throw new Error(`A mask could not be read for the project (${String(response.status)}).`);
        return await response.blob();
    }
}
/** Read a file time Comfy reports in milliseconds. */
function time(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? new Date(value) : null;
}
/** Read and drive the workflow tabs Comfy owns, for opening a project into one. */
export class ComfyProjectWorkflows {
    options;
    #opening = false;
    constructor(options) {
        this.options = options;
    }
    activeName() {
        const active = activeComfyWorkflow(this.#store());
        return isRecord(active) && typeof active.filename === 'string' ? active.filename : null;
    }
    openNames() {
        const open = rawComfyOpenWorkflows(this.#store());
        return Array.isArray(open)
            ? open.flatMap((workflow) => isRecord(workflow) && typeof workflow.filename === 'string' ? [workflow.filename] : [])
            : [];
    }
    /**
     * Read the workflow as a run would send it, so the input canvas can capture what it holds
     * exactly as it does for a run: it reads a loader's settings from the prompt beside the
     * workflow, which the workflow alone does not carry.
     */
    async serialize() {
        const app = this.options.app;
        const payload = await requireComfyGraphPrompt(app, 'The workflow cannot be read.');
        const prepared = await this.options.captureInputs(payload);
        const workflow = isRecord(prepared) ? prepared.workflow : null;
        if (!isRecord(workflow))
            throw new Error('The workflow cannot be read.');
        return workflow;
    }
    /** Build synchronously in the exact new workflow and retain every pre-existing tab on failure. */
    async openWorkflow(name, build) {
        if (this.#opening)
            throw new Error('A workflow is already opening.');
        const store = this.#store();
        if (typeof store.closeWorkflow !== 'function' || typeof store.renameWorkflow !== 'function')
            throw new Error('Comfy workflow creation is unavailable.');
        const before = rawComfyOpenWorkflows(store);
        if (!Array.isArray(before))
            throw new Error('Comfy workflow inventory is unavailable.');
        const existing = new Set(before);
        const previous = activeComfyWorkflow(store);
        let opened;
        this.#opening = true;
        try {
            await this.options.command(comfyCommandIds.newBlankWorkflow);
            const workflow = activeComfyWorkflow(store);
            if (!isRecord(workflow) || existing.has(workflow) || workflow.isTemporary !== true)
                throw new Error('Comfy did not open a new workflow.');
            opened = workflow;
            const { path, filename, fullFilename } = workflow;
            if (typeof path !== 'string' ||
                typeof filename !== 'string' ||
                typeof fullFilename !== 'string' ||
                !fullFilename.startsWith(filename))
                throw new Error('Comfy workflow renaming is unavailable.');
            const title = filename === name ? name : availableComfyWorkflowTitle(store, name);
            if (filename !== title) {
                const next = path.slice(0, path.lastIndexOf('/') + 1) + title + fullFilename.slice(filename.length);
                await Reflect.apply(store.renameWorkflow, store, [workflow, next]);
            }
            if (activeComfyWorkflow(store) !== workflow)
                throw new Error('The workflow changed before import.');
            const result = build(title);
            this.options.documentBuilt?.();
            return result;
        }
        catch (error) {
            await rollbackComfyWorkflowOpen(this.options.app, store, previous, opened, error);
            throw error;
        }
        finally {
            this.#opening = false;
        }
    }
    /**
     * Take the workflow as it is now for Comfy's saved state, so closing its tab does not ask to
     * save a project that was just written. A later edit makes it unsaved again as usual.
     */
    markSaved() {
        const workflow = activeComfyWorkflow(this.#store());
        const tracker = isRecord(workflow) ? comfyWorkflowTracker(workflow) : null;
        if (!isRecord(tracker))
            return;
        for (const step of ['checkState', 'reset', 'updateModified']) {
            const run = tracker[step];
            if (typeof run === 'function')
                Reflect.apply(run, tracker, []);
        }
    }
    /** Prepare the compiled graph builder before allocating its destination. */
    prepareScript(source) {
        return this.options.prepareScript(source);
    }
    /** Narrow Comfy's workflow store on every use; it is replaced as Comfy starts. */
    #store() {
        const app = this.options.app;
        const manager = comfyExtensionManagerValue(app);
        const store = isRecord(manager) ? rawComfyWorkflowStore(manager) : null;
        if (!isRecord(store))
            throw new Error("Comfy's workflows are unavailable.");
        return store;
    }
}
