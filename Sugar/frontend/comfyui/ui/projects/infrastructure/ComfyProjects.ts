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
import type { WorkflowFileIntent } from '../../core/file_drag/DraggedFiles.js';
import { requireComfyGraphPrompt } from '../../core/ComfyGraphPrompt.js';
import { backendFailure } from '../../core/BackendFailure.js';
import {
  ComfyUserFileTransport,
  completeFileRequest,
} from '../../core/user_files/ComfyUserFileTransport.js';
import { openNewComfyDocument } from '../../core/ComfyWorkflowOpening.js';
import { comfyInputImageUpload } from '../../core/ComfyInputImageUpload.js';
import { comfyTrackedGraph } from '../../core/ComfyTrackedDocument.js';
import { checkedWorkflowTracker } from '../../core/ComfyTrackedWorkflow.js';
import { comfyFileViewPath } from '../../core/ComfyFileView.js';
import { comfyExtensionManagerValue } from '../../core/ComfyExtensionManager.js';
import {
  activeComfyWorkflow,
  rawComfyOpenWorkflows,
  rawComfyWorkflowStore,
} from '../../core/ComfyWorkflowStore.js';
import { isRecord, type UnknownRecord } from '../../types/common.js';
import { maskLeaf, PROJECTS_FOLDER } from '../domain/ProjectScript.js';
import type { ProjectMaskInputs } from '../application/ProjectMasks.js';
import type {
  ProjectFile,
  ProjectFileStore,
  ProjectWorkflowHost,
  ProjectSaveSource,
} from '../application/ProjectScripts.js';

/** The part of a fetch response this adapter reads. */
export interface ProjectApiResponse {
  readonly ok?: boolean;
  readonly status?: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
  blob(): Promise<Blob>;
}
export type ProjectApiFetch = (path: string, options?: RequestInit) => Promise<ProjectApiResponse>;

/** List, read, write and move project files through Comfy's per-user file storage. */
export class ComfyProjectFiles
  extends ComfyUserFileTransport<ProjectApiResponse>
  implements ProjectFileStore
{
  /** Bind the host's configured backend fetch. */
  constructor(
    fetchApi: ProjectApiFetch,
    readonly requireCurrent: () => void,
    signal?: AbortSignal,
  ) {
    super(fetchApi, PROJECTS_FOLDER, 30_000, signal);
  }

  async list(): Promise<readonly ProjectFile[]> {
    return this.listUserFiles(async (response) => {
      if (response.status === 404) return [];
      if (!response.ok)
        throw new Error(`The projects folder could not be listed (${String(response.status)}).`);
      const entries: unknown = await response.json();
      if (!Array.isArray(entries)) throw new Error('The projects folder listing is invalid.');
      return entries.flatMap((entry: unknown): ProjectFile[] =>
        isRecord(entry) && typeof entry.path === 'string' && entry.path
          ? [{ path: entry.path, modified: time(entry.modified), created: time(entry.created) }]
          : [],
      );
    });
  }

  async read(path: string): Promise<string | null> {
    return this.readFile(path, async (response) => {
      if (response.status === 404) return null;
      if (!response.ok)
        throw new Error(`The project file could not be read (${String(response.status)}).`);
      return await response.text();
    });
  }

  async create(path: string, text: string): Promise<void> {
    const response = await this.createFile(path, text);
    if (response.status === 409)
      throw new Error('Another file already exists at ' + path + '. Choose another name.');
    if (!response.ok)
      throw new Error(`The project file could not be written (${String(response.status)}).`);
  }

  async readBytes(path: string): Promise<Blob | null> {
    return this.readFile(path, async (response) => {
      if (response.status === 404) return null;
      if (!response.ok)
        throw new Error(`The project file could not be read (${String(response.status)}).`);
      return await response.blob();
    });
  }

  async writeBytes(path: string, bytes: Blob): Promise<void> {
    const response = await this.writeFile(path, bytes, 'application/octet-stream', true);
    if (!response.ok)
      throw new Error(`The project file could not be written (${String(response.status)}).`);
  }

  async move(from: string, to: string): Promise<'moved' | 'exists' | 'missing'> {
    const response = await this.moveFile(from, to);
    if (response.status === 409) return 'exists';
    if (response.status === 404) return 'missing';
    if (!response.ok)
      throw new Error(`The project file could not be moved (${String(response.status)}).`);
    return 'moved';
  }
}

/** Use the desktop dialog's full path for both the write and its independent readback. */
export class ComfyExternalScripts {
  constructor(
    private readonly fetchApi: ProjectApiFetch,
    private readonly requireCurrent: () => void,
    private readonly signal?: AbortSignal,
  ) {}

  async folder(): Promise<string> {
    const body = await this.#request((signal) =>
      this.fetchApi('/sugarcubes/projects/folder', { cache: 'no-store', signal }),
    );
    if (!isRecord(body) || typeof body.folder !== 'string' || !body.folder)
      throw new Error('The projects folder is unavailable.');
    return body.folder;
  }

  async read(path: string): Promise<string> {
    const body = await this.#request((signal) =>
      this.fetchApi('/sugarcubes/projects/script/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
        signal,
      }),
    );
    if (!isRecord(body) || typeof body.text !== 'string')
      throw new Error('The Sugar script could not be read.');
    return body.text;
  }

  async write(path: string, text: string): Promise<void> {
    this.requireCurrent();
    const uncertain = 'Save unconfirmed. Check ' + path + ' before retrying.';
    try {
      const body = await this.#request((signal) =>
        this.fetchApi('/sugarcubes/projects/script/write', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path, text }),
          signal,
        }),
      );
      if (isRecord(body) && body.written === true && (await this.read(path)) === text) return;
    } catch (error: unknown) {
      throw new Error(uncertain, { cause: error });
    }
    throw new Error(uncertain);
  }

  async #request(send: (signal: AbortSignal) => Promise<ProjectApiResponse>): Promise<unknown> {
    const result = await completeFileRequest(
      30_000,
      send,
      async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw new Error(backendFailure(body).text || 'The project request failed.');
        return body;
      },
      this.signal,
    );
    this.requireCurrent();
    return result;
  }
}

/** Put masks into, and read them from, the input folder Comfy's loaders read. */
export class ComfyProjectMaskInputs implements ProjectMaskInputs {
  /** Bind the host's configured backend fetch. */
  constructor(
    private readonly fetchApi: ProjectApiFetch,
    private readonly signal?: AbortSignal,
  ) {}

  async put(inputName: string, bytes: Blob): Promise<void> {
    const path = inputName.replaceAll('\\', '/');
    const subfolder = path.slice(0, Math.max(0, path.lastIndexOf('/')));
    const name = maskLeaf(path);
    await completeFileRequest(
      30_000,
      (signal) => {
        const request = comfyInputImageUpload(bytes, name, subfolder, 'replace-project-mask');
        request[1].signal = signal;
        return this.fetchApi(...request);
      },
      async (response) => {
        if (!response.ok)
          throw new Error(
            `A project mask could not be made loadable (${String(response.status)}).`,
          );
        const body = await response.json();
        if (
          !isRecord(body) ||
          body.type !== 'input' ||
          body.name !== name ||
          body.subfolder !== subfolder
        )
          throw new Error('Comfy did not confirm the requested project mask.');
      },
      this.signal,
    );
  }

  async get(inputName: string): Promise<Blob | null> {
    const path = inputName.replaceAll('\\', '/');
    const route = comfyFileViewPath(
      {
        filename: maskLeaf(path),
        subfolder: path.slice(0, Math.max(0, path.lastIndexOf('/'))),
        type: 'input',
      },
      'client',
    );
    return completeFileRequest(
      30_000,
      (signal) => this.fetchApi(route, { cache: 'no-store', signal }),
      async (response) => {
        if (response.status === 404 || response.status === 400) return null;
        if (!response.ok)
          throw new Error(`A mask could not be read for the project (${String(response.status)}).`);
        return response.blob();
      },
      this.signal,
    );
  }
}

/** Read a file time Comfy reports in milliseconds. */
function time(value: unknown): Date | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? new Date(value) : null;
}

export interface ComfyProjectWorkflowsOptions {
  /** Comfy's application object, read as untrusted host state. */
  readonly app: unknown;
  /** Compile a script without changing the shown workflow. */
  prepareScript(source: string): Promise<() => unknown>;
  /** Reconcile the presentation from the newly built document. */
  documentBuilt?(): void;
  /** Return a queue payload with what its input canvas holds captured into files, as a run does. */
  captureInputs(payload: unknown): Promise<unknown>;
}

/** Read and drive the workflow tabs Comfy owns, for opening a project into one. */
export class ComfyProjectWorkflows implements ProjectWorkflowHost {
  #opening = false;
  #saveGeneration = 0;

  constructor(private readonly options: ComfyProjectWorkflowsOptions) {}

  activeName(): string | null {
    const active = activeComfyWorkflow(this.#store());
    return isRecord(active) && typeof active.filename === 'string' ? active.filename : null;
  }

  openNames(): readonly string[] {
    const open = rawComfyOpenWorkflows(this.#store());
    return Array.isArray(open)
      ? open.flatMap((workflow: unknown) =>
          isRecord(workflow) && typeof workflow.filename === 'string' ? [workflow.filename] : [],
        )
      : [];
  }

  /** Capture native identity before a file dialog can transfer focus to a different tab. */
  captureSave(): ProjectSaveSource {
    const generation = ++this.#saveGeneration;
    const store = this.#store();
    const workflow = activeComfyWorkflow(store);
    if (!isRecord(workflow)) throw new Error('No workflow is selected.');
    const name = workflow.filename;
    const path = workflow.path;
    const tracker = checkedWorkflowTracker(workflow);
    const current = (): boolean =>
      generation === this.#saveGeneration &&
      store === this.#store() &&
      activeComfyWorkflow(store) === workflow &&
      workflow.filename === name &&
      workflow.path === path &&
      checkedWorkflowTracker(workflow) === tracker;
    const check = (): void => {
      if (tracker && current() && typeof tracker.checkState === 'function') tracker.checkState();
    };
    check();
    const revision = tracker && comfyTrackedGraph(tracker);
    const unchanged = (): boolean =>
      current() && (!tracker || revision === comfyTrackedGraph(tracker));
    const requireCurrent = (): void => {
      if (!unchanged())
        throw new Error('The workflow changed. Choose the workflow and save again.');
    };
    return {
      name: typeof name === 'string' ? name : null,
      requireCurrent,
      serialize: () => this.serialize(requireCurrent),
      markSaved: () => {
        if (!tracker || !unchanged()) return;
        check();
        if (!unchanged()) return;
        if (typeof tracker.reset === 'function') tracker.reset();
        if (unchanged() && typeof tracker.updateModified === 'function') tracker.updateModified();
      },
    };
  }

  /**
   * Read the workflow as a run would send it, so the input canvas can capture what it holds
   * exactly as it does for a run: it reads a loader's settings from the prompt beside the
   * workflow, which the workflow alone does not carry.
   */
  async serialize(requireCurrent: () => void): Promise<unknown> {
    requireCurrent();
    const app = this.options.app;
    const payload = await requireComfyGraphPrompt(app, 'The workflow cannot be read.');
    requireCurrent();
    const prepared = await this.options.captureInputs(payload);
    requireCurrent();
    const workflow: unknown = isRecord(prepared) ? prepared.workflow : null;
    if (!isRecord(workflow)) throw new Error('The workflow cannot be read.');
    return workflow;
  }

  /** Build synchronously in the exact new workflow and retain every pre-existing tab on failure. */
  async openWorkflow<T>(
    name: string,
    build: (title: string) => T,
    intent?: WorkflowFileIntent,
  ): Promise<T> {
    if (this.#opening) throw new Error('A workflow is already opening.');
    this.#opening = true;
    try {
      return await openNewComfyDocument(
        this.options.app,
        {
          version: 0.4,
          nodes: [],
          links: [],
          groups: [],
          extra: {},
        },
        name,
        (title) => {
          const result = build(title);
          this.options.documentBuilt?.();
          return result;
        },
        undefined,
        intent,
      );
    } finally {
      this.#opening = false;
    }
  }

  /** Prepare the compiled graph builder before allocating its destination. */
  prepareScript(source: string): Promise<() => unknown> {
    return this.options.prepareScript(source);
  }

  /** Narrow Comfy's workflow store on every use; it is replaced as Comfy starts. */
  #store(): UnknownRecord {
    const app = this.options.app;
    const manager = comfyExtensionManagerValue(app);
    const store = isRecord(manager) ? rawComfyWorkflowStore(manager) : null;
    if (!isRecord(store)) throw new Error("Comfy's workflows are unavailable.");
    return store;
  }
}
