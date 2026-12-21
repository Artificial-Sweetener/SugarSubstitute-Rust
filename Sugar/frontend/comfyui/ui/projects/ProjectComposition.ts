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
import {
  rawComfyCommandService,
  hasComfyCommandExecutor,
  rawComfyCommandExecutor,
} from '../core/ComfyCommandService.js';
import { comfyExtensionManagerValue } from '../core/ComfyExtensionManager.js';
import { isRecord } from '../types/common.js';
import type { CubeLibraryApi } from '../core/CubeLibraryApi.js';
import { SugarScriptAuthoringApi } from '../sugarscript/SugarScriptAuthoringApi.js';
import type { CubeStackView } from '../cube/chain/CubeStackView.js';
import { uniqueTabName } from './domain/ProjectScript.js';
import { ProjectScripts } from './application/ProjectScripts.js';
import { ProjectMasks } from './application/ProjectMasks.js';
import {
  ComfyProjectFiles,
  ComfyProjectMaskInputs,
  ComfyProjectWorkflows,
  type ProjectApiResponse,
} from './infrastructure/ComfyProjects.js';
import {
  projectCommands,
  type ProjectCommand,
  type ProjectStorage,
  type ProjectDialogs,
  type ProjectHostDialog,
} from './presentation/ProjectCommands.js';
import { pickScriptFile } from './presentation/ScriptFilePicker.js';

export interface ProjectCompositionOptions {
  /** Comfy's application object, read as untrusted host state. */
  readonly app: unknown;
  /** Comfy's API object, whose fetch carries the host's addressing and user headers. */
  readonly api: unknown;
  readonly cubeApi: CubeLibraryApi;
  readonly dialogs: ProjectDialogs;
  notify(severity: 'success' | 'error', title: string, message: string): void;
  describe(error: unknown): string;
  prepareScript(source: string): Promise<() => unknown>;
  documentBuilt(): void;
  /** The stack the page shows, which a saved script lists its Cubes in. */
  stack(): CubeStackView | null;
  /** Prepare a queue payload's inputs the way a run does: canvas sources captured into files. */
  prepareInputs(payload: unknown): Promise<{ readonly payload: unknown }>;
  /** The host's own file dialog, used while the page runs in a host that shows one. */
  readonly hostDialog?: ProjectHostDialog;
}

/** The backend's own words for a failed read or write, or `fallback` when it gave none. */
function externalFailure(body: unknown, fallback: string): string {
  return backendFailure(body).text || fallback;
}

/** The project feature as the page uses it. */
export interface Projects {
  /** The four project commands, ready to register with Comfy and to list in a menu. */
  readonly commands: readonly ProjectCommand[];
  /** Open a script the person brought to the page, by its file name and text, in its own tab. */
  open(name: string, text: string): Promise<string>;
  /** Share tab custody with other materialized workflow imports. */
  openWorkflow<T>(name: string, build: () => T): Promise<T>;
}

/** Build the project feature over Comfy's services. */
export function createProjects(options: ProjectCompositionOptions): Projects {
  /** Run one Comfy command through the host's own command service. */
  const command = async (id: string): Promise<void> => {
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
  let reading: AbortController | undefined;
  function storage(operation: 'open' | 'save'): ProjectStorage {
    if (operation === 'open') {
      reading?.abort();
      reading = new AbortController();
    }
    const signal = operation === 'open' ? reading?.signal : undefined;
    const account = new ComfyUserFiles<ProjectApiResponse>(() => options.api, signal);
    const fetchApi = (path: string, init?: RequestInit) => account.fetch(path, init);
    const requireCurrent = () => account.requireCurrent();
    const files = new ComfyProjectFiles(fetchApi, requireCurrent, signal);
    const scripts = new ProjectScripts(
      files,
      workflows,
      (workflow) => language.render(workflow, options.stack()),
      new ProjectMasks(files, new ComfyProjectMaskInputs(fetchApi)),
    );
    return {
      scripts,
      external: {
        read: async (path) => {
          const response = await fetchApi('/sugarcubes/projects/script/read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path }),
          });
          const body: unknown = await response.json().catch(() => null);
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
          const body: unknown = await response.json().catch(() => null);
          if (response.ok && (!isRecord(body) || body.written !== true))
            throw new Error('Save unconfirmed. Check ' + path + ' before retrying.');
          if (!response.ok)
            throw new Error(externalFailure(body, 'The Sugar script could not be written.'));
        },
      },
      projectsFolder: async () => {
        const response = await fetchApi('/sugarcubes/projects/folder');
        const body: unknown = response.ok ? await response.json() : null;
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
    openWorkflow: (name, build) =>
      workflows.openWorkflow(uniqueTabName(name, workflows.openNames()), build),
  };
}
