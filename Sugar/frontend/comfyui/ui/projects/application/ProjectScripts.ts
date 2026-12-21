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
/** Open and save project scripts the way SugarSubstitute did, over ports this owner does not implement. */
import type { WorkflowFileIntent } from '../../core/file_drag/DraggedFiles.js';
import {
  isProjectScript,
  namedScriptPath,
  projectDocument,
  projectNameError,
  projectNameOf,
  projectOwnerOf,
  projectScriptPath,
  SCRIPT_EXTENSION,
  uniqueTabName,
  versionPath,
} from '../domain/ProjectScript.js';
import type { ProjectMasks } from './ProjectMasks.js';

/** One file of the projects folder: its path inside the folder and its file times. */
export interface ProjectFile {
  readonly path: string;
  readonly modified: Date | null;
  readonly created: Date | null;
}

/** The projects folder. */
export interface ProjectFileStore {
  /** Refuse a superseded request or a different Comfy user. */
  requireCurrent(): void;
  validatePath(path: string): void;
  /** Every file of the folder; a folder that does not exist yet holds none. */
  list(): Promise<readonly ProjectFile[]>;
  /** One file's text, or `null` when it does not exist. */
  read(path: string): Promise<string | null>;
  /** Publish a new script without replacing another writer. */
  create(path: string, text: string): Promise<void>;
  /** Move one file, never replacing another. */
  move(from: string, to: string): Promise<'moved' | 'exists' | 'missing'>;
  /** One file's bytes, or `null` when it does not exist. */
  readBytes(path: string): Promise<Blob | null>;
  /** Write one file's bytes, replacing what is there. */
  writeBytes(path: string, bytes: Blob): Promise<void>;
}

/** The workflow tabs a project is opened into and saved from. */
export interface ProjectWorkflowHost {
  /** Capture the source before a dialog or asynchronous prompt can change it. */
  captureSave(): ProjectSaveSource;
  openNames(): readonly string[];
  /** Compile once before creating any workflow tab. */
  prepareScript(source: string): Promise<() => unknown>;
  /** Allocate, name and build in a new tab, closing that exact tab on failure. */
  openWorkflow<T>(
    name: string,
    build: (title: string) => T,
    intent?: WorkflowFileIntent,
  ): Promise<T>;
}

/** A save owns one native workflow and its original revision. */
export interface ProjectSaveSource {
  readonly name: string | null;
  serialize(): Promise<unknown>;
  requireCurrent(): void;
  markSaved(): void;
}

/** One file a mask loader reads, and the name a project keeps it under. */
export interface ProjectMaskFile {
  readonly file: string;
  readonly name: string;
}

/** A workflow written as its project script, with the mask files its loaders name. */
export interface ProjectRendering {
  readonly source: string;
  readonly maskFiles: readonly ProjectMaskFile[];
}

/** Turn a workflow into its project script. */
export type ProjectScriptRenderer = (workflow: unknown) => Promise<ProjectRendering>;

/** What a save wrote. */
export interface SavedProject {
  readonly path: string;
  /** Where the copy it replaced was kept, or `null` when it replaced none. */
  readonly kept: string | null;
}

const MOVE_ATTEMPTS = 100;

/**
 * Open, save and save-as project scripts.
 *
 * A project is the folder named after its workflow tab. Saving always writes
 * `<tab name>/<tab name>.sugar` and first keeps the copy it replaces under `versions/`; the
 * script itself carries the tab's name in its header.
 */
export class ProjectScripts {
  constructor(
    private readonly files: ProjectFileStore,
    private readonly workflows: ProjectWorkflowHost,
    private readonly render: ProjectScriptRenderer,
    private readonly masks: ProjectMasks | null = null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** List the scripts a person can open, by path, most recently written first. */
  async scripts(): Promise<readonly ProjectFile[]> {
    const scripts = (await this.files.list()).filter((file) => isProjectScript(file.path));
    return [...scripts].sort(
      (left, right) =>
        (right.modified?.getTime() ?? 0) - (left.modified?.getTime() ?? 0) ||
        left.path.localeCompare(right.path),
    );
  }

  /** Open one script into a new tab named for its project; returns that tab's name. */
  async open(path: string): Promise<string> {
    const stored = await this.files.read(path);
    if (stored === null) throw new Error('The project script no longer exists.');
    return this.#build(path, stored);
  }

  /** Resolve companion masks only when the picked bytes identify a single project folder. */
  async openPicked(file: string, stored: string, intent?: WorkflowFileIntent): Promise<string> {
    let match: string | null = null;
    for (const candidate of await this.scripts()) {
      if (candidate.path.slice(candidate.path.lastIndexOf('/') + 1) !== file) continue;
      if ((await this.files.read(candidate.path)) !== stored) continue;
      if (match && projectOwnerOf(match) !== projectOwnerOf(candidate.path))
        throw new Error('Several projects contain this script. Open it by its project path.');
      match = candidate.path;
    }
    return match ? this.#build(match, stored, intent) : this.openExternal(file, stored, intent);
  }

  /** A script outside the projects folder has no project directory to read masks from. */
  openExternal(name: string, stored: string, intent?: WorkflowFileIntent): Promise<string> {
    if (!name || /[\\/]/u.test(name)) throw new Error('The script file name is invalid.');
    return this.#build(name, stored, intent);
  }

  /** Build `stored`, the text of the script at `path`, in a new tab. */
  async #build(path: string, stored: string, intent?: WorkflowFileIntent): Promise<string> {
    // A script is stored with Windows line endings; a multi-line value holds plain newlines.
    const plain = stored.replace(/\r\n?/g, '\n');
    intent?.requireCurrent();
    const owner = projectOwnerOf(path);
    const text = owner && this.masks ? await this.masks.bring(owner, plain) : plain;
    this.files.requireCurrent();
    const build = await this.workflows.prepareScript(text);
    this.files.requireCurrent();
    const name = uniqueTabName(projectNameOf(text, path), this.workflows.openNames());
    return this.workflows.openWorkflow(
      name,
      (title) => {
        this.files.requireCurrent();
        build();
        return title;
      },
      intent,
    );
  }

  /** Bind the source before collecting a destination. */
  beginSave(): ProjectSave {
    return new ProjectSave(
      this.workflows.captureSave(),
      this.files,
      this.render,
      this.masks,
      this.now,
    );
  }
}

/** Persist one captured workflow to the chosen destination. */
export class ProjectSave {
  constructor(
    private readonly source: ProjectSaveSource,
    private readonly files: ProjectFileStore,
    private readonly render: ProjectScriptRenderer,
    private readonly masks: ProjectMasks | null,
    private readonly now: () => Date,
  ) {}

  /** Save the shown workflow as its project's script. */
  async save(): Promise<SavedProject> {
    const name = this.#name();
    return this.#write(name, projectScriptPath(name));
  }

  /** Save the shown workflow under another file name inside its project's folder. */
  async saveAs(file: string): Promise<SavedProject> {
    const error = projectNameError(file);
    if (error) throw new Error(error);
    const name = this.#name();
    return this.#write(name, namedScriptPath(name, file));
  }

  /**
   * Where a save dialog for the shown workflow starts, inside the projects folder: the
   * project's own folder once it exists, with the project's script name suggested.
   */
  async saveAsPlace(): Promise<{ readonly folder: string; readonly file: string }> {
    const name = this.#name();
    const exists = (await this.files.list()).some((file) => file.path.startsWith(`${name}/`));
    return { folder: exists ? name : '', file: name + SCRIPT_EXTENSION };
  }

  /**
   * Save the shown workflow at a path the person chose inside the projects folder. Its masks
   * are kept with the folder the script sits in, where opening it looks for them.
   */
  async saveTo(path: string): Promise<SavedProject> {
    const parts = path.split('/');
    const leaf = parts[parts.length - 1] ?? '';
    const invalid = parts.map(projectNameError).find((error) => error !== null);
    if (invalid) throw new Error(invalid);
    if (!isProjectScript(path) || leaf.length <= SCRIPT_EXTENSION.length)
      throw new Error('Save a Sugar script as a .sugar file outside a versions folder.');
    return this.#write(this.#name(), path);
  }

  /**
   * Save the shown workflow as a script the person keeps outside the projects folder. Its
   * masks stay with the project of its name, where a save inside the folder keeps them.
   */
  async saveElsewhere(write: (text: string) => Promise<void>): Promise<void> {
    const name = this.#name();
    this.files.requireCurrent();
    const rendered = await this.render(await this.source.serialize());
    this.source.requireCurrent();
    const script = this.masks
      ? await this.masks.keep(name, rendered.source, rendered.maskFiles, this.source.requireCurrent)
      : rendered.source;
    this.source.requireCurrent();
    await write(projectDocument(name, script));
    this.files.requireCurrent();
    this.source.markSaved();
  }

  /** The shown workflow's name, refused when it cannot name a project folder. */
  #name(): string {
    const name = this.source.name?.trim() ?? '';
    const error = projectNameError(name);
    if (error) throw new Error(`The workflow's name cannot name a project. ${error}`);
    return name;
  }

  /** Render first, so a workflow that cannot be written leaves the existing script untouched. */
  async #write(name: string, path: string): Promise<SavedProject> {
    this.files.validatePath(path);
    this.files.requireCurrent();
    const rendered = await this.render(await this.source.serialize());
    this.source.requireCurrent();
    const script = this.masks
      ? await this.masks.keep(
          projectOwnerOf(path) ?? name,
          rendered.source,
          rendered.maskFiles,
          this.source.requireCurrent,
        )
      : rendered.source;
    const existing = (await this.files.list()).find((file) => file.path === path);
    this.source.requireCurrent();
    let kept: string | null = null;
    if (existing) {
      // The kept copy is named for when its file was created, as SugarSubstitute named it.
      const written = existing.created ?? existing.modified ?? this.now();
      for (let attempt = 0; attempt < MOVE_ATTEMPTS && kept === null; attempt += 1) {
        const destination = versionPath(path, written, attempt);
        this.source.requireCurrent();
        const moved = await this.files.move(path, destination);
        if (moved === 'moved') kept = destination;
        else if (moved === 'missing') break;
      }
      if (kept === null && (await this.files.read(path)) !== null)
        throw new Error('The previous copy of the project script could not be kept.');
    }
    if (!kept) this.source.requireCurrent();
    try {
      await this.files.create(path, projectDocument(name, script));
    } catch (cause) {
      if (!kept) throw cause;
      throw new Error(
        'Check ' + path + ' before retrying. The previous script is at ' + kept + '.',
        { cause },
      );
    }
    this.files.requireCurrent();
    this.source.markSaved();
    return { path, kept };
  }
}
