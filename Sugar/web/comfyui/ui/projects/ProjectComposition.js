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
/** Compose the project feature over Comfy's file storage, workflow tabs and SugarCubes' dialogs. */
import { ComfyUserFiles } from '../core/user_files/ComfyUserFileTransport.js';
import { backendFailure } from '../core/BackendFailure.js';
import { comfyCommandIds } from '../core/ComfyCommandIds.js';
import { rawComfyCommandService, hasComfyCommandExecutor, rawComfyCommandExecutor, } from '../core/ComfyCommandService.js';
import { comfyExtensionManagerValue } from '../core/ComfyExtensionManager.js';
import { isRecord } from '../types/common.js';
import { SugarScriptAuthoringApi } from '../sugarscript/SugarScriptAuthoringApi.js';
import { uniqueTabName } from './domain/ProjectScript.js';
import { ProjectScripts } from './application/ProjectScripts.js';
import { ProjectMasks } from './application/ProjectMasks.js';
import { ComfyProjectFiles, ComfyProjectMaskInputs, ComfyProjectWorkflows, } from './infrastructure/ComfyProjects.js';
import { projectCommands, } from './presentation/ProjectCommands.js';
import { pickScriptFile } from './presentation/ScriptFilePicker.js';
/** The backend's own words for a failed read or write, or `fallback` when it gave none. */
function externalFailure(body, fallback) {
    return backendFailure(body).text || fallback;
}
/** Build the project feature over Comfy's services. */
export function createProjects(options) {
    /** Run one Comfy command through the host's own command service. */
    const command = async (id) => {
        const app = options.app;
        const manager = comfyExtensionManagerValue(app);
        const commands = isRecord(manager) ? rawComfyCommandService(manager) : null;
        if (!isRecord(commands) || !hasComfyCommandExecutor(commands))
            throw new Error("Comfy's commands are unavailable.");
        await Reflect.apply(rawComfyCommandExecutor(commands), commands, [id]);
    };
    const language = new SugarScriptAuthoringApi(options.cubeApi);
    const workflows = new ComfyProjectWorkflows({
        app: options.app,
        prepareScript: options.prepareScript,
        documentBuilt: options.documentBuilt,
        captureInputs: async (payload) => (await options.prepareInputs(payload)).payload,
    });
    let reading;
    function storage(operation) {
        if (operation === 'open') {
            reading?.abort();
            reading = new AbortController();
        }
        const signal = operation === 'open' ? reading?.signal : undefined;
        const account = new ComfyUserFiles(() => options.api, signal);
        const fetchApi = (path, init) => account.fetch(path, init);
        const requireCurrent = () => account.requireCurrent();
        const files = new ComfyProjectFiles(fetchApi, requireCurrent, signal);
        const scripts = new ProjectScripts(files, workflows, (workflow) => language.render(workflow, options.stack()), new ProjectMasks(files, new ComfyProjectMaskInputs(fetchApi)));
        return {
            scripts,
            external: {
                read: async (path) => {
                    const response = await fetchApi('/sugarcubes/projects/script/read', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ path }),
                    });
                    const body = await response.json().catch(() => null);
                    const text = isRecord(body) ? body.text : null;
                    if (!response.ok || typeof text !== 'string')
                        throw new Error(externalFailure(body, 'The Sugar script could not be read.'));
                    return text;
                },
                write: async (path, text) => {
                    const response = await fetchApi('/sugarcubes/projects/script/write', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ path, text }),
                    });
                    const body = await response.json().catch(() => null);
                    if (response.ok && (!isRecord(body) || body.written !== true))
                        throw new Error('Save unconfirmed. Check ' + path + ' before retrying.');
                    if (!response.ok)
                        throw new Error(externalFailure(body, 'The Sugar script could not be written.'));
                },
            },
            projectsFolder: async () => {
                const response = await fetchApi('/sugarcubes/projects/folder');
                const body = response.ok ? await response.json() : null;
                requireCurrent();
                const folder = isRecord(body) ? body.folder : null;
                if (typeof folder !== 'string' || !folder)
                    throw new Error('The projects folder is unavailable.');
                return folder;
            },
        };
    }
    const commands = projectCommands({
        storage,
        dialogs: options.dialogs,
        pickScript: () => pickScriptFile(document),
        ...(options.hostDialog ? { hostDialog: options.hostDialog } : {}),
        notify: options.notify,
        describe: options.describe,
        exportWorkflow: () => command(comfyCommandIds.exportWorkflow),
    });
    return {
        commands,
        open: (name, text) => storage('open').scripts.openPicked(name, text),
        openWorkflow: (name, build) => workflows.openWorkflow(uniqueTabName(name, workflows.openNames()), build),
    };
}
