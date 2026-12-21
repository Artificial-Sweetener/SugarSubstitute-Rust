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
/** Offer a project's open and save actions as commands, with the same names SugarSubstitute used. */
import { projectNameError } from '../domain/ProjectScript.js';
import type { ProjectScripts } from '../application/ProjectScripts.js';
import type { PickedScript } from './ScriptFilePicker.js';

/** The dialogs the commands ask the person through. */
export interface ProjectDialogs {
  promptText(options: {
    title?: string;
    label?: string;
    initialValue?: string;
    confirmLabel?: string;
    validate?: (value: string) => string | null;
  }): Promise<string | null>;
}

/**
 * A host's own file dialog. It starts in `start`, a forward-slashed path below `folder` (empty
 * for `folder` itself), and says where the person chose relative to `folder`.
 */
export interface ProjectHostDialog {
  /** Whether a host is there to show the dialog. */
  readonly available: boolean;
  open(folder: string, start: string, extension: string): Promise<ProjectChoice | null>;
  save(
    folder: string,
    start: string,
    name: string,
    extension: string,
  ): Promise<ProjectChoice | null>;
}

/**
 * A chosen file: its name, its path below the named folder or `''` when outside it, and its
 * full path on the machine ComfyUI runs on.
 */
export interface ProjectChoice {
  readonly name: string;
  readonly relative: string;
  readonly path: string;
}

/** Read and write a Sugar script kept outside the projects folder, by its full path. */
export interface ExternalScripts {
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
}

/** The extension the host's dialog offers, without its dot. */
const SCRIPT_TYPE = 'sugar';

export interface ProjectStorage {
  readonly scripts: ProjectScripts;
  /** The projects folder's own path on the machine ComfyUI runs on. */
  projectsFolder(): Promise<string>;
  /** Scripts the person keeps outside the projects folder. */
  readonly external: ExternalScripts;
}

export interface ProjectCommandOptions {
  storage(operation: 'open' | 'save'): ProjectStorage;
  readonly dialogs: ProjectDialogs;
  /** Let the person choose a script in the operating system's file dialog; `null` when dismissed. */
  pickScript(): Promise<PickedScript | null>;
  /**
   * The host's own file dialog. While one is available, Open starts in the projects folder and
   * Save As is the operating system's save dialog.
   */
  readonly hostDialog?: ProjectHostDialog;
  /** Tell the person what a command did. */
  notify(severity: 'success' | 'error', title: string, message: string): void;
  /** Describe an unknown failure. */
  describe(error: unknown): string;
  /** Comfy's own export of the shown workflow. */
  exportWorkflow(): Promise<void>;
}

/** One command, as Comfy registers it and as a menu lists it. */
export interface ProjectCommand {
  readonly id: string;
  readonly label: string;
  function(): Promise<void>;
}

/** Open a project script chosen in the operating system's file dialog. */
export const OPEN_SUGAR_SCRIPT = 'SugarCubes.OpenSugarScript';
/** Save the shown workflow as its project script. */
export const SAVE_SUGAR_SCRIPT = 'SugarCubes.SaveSugarScript';
/** Save the shown workflow under another file name in its project. */
export const SAVE_SUGAR_SCRIPT_AS = 'SugarCubes.SaveSugarScriptAs';
/** Export the shown workflow as a Comfy workflow file. */
export const EXPORT_COMFY_WORKFLOW = 'SugarCubes.ExportComfyWorkflow';

/**
 * Build the four project commands in menu order.
 *
 * Every command reports its own failure, so a menu or a keybinding that runs one never sees it
 * reject.
 */
export function projectCommands(options: ProjectCommandOptions): readonly ProjectCommand[] {
  const { dialogs, notify, describe } = options;
  /** Run one action; a failure is told to the person under the action's own title. */
  const guarded = (title: string, action: () => Promise<void>) => async (): Promise<void> => {
    try {
      await action();
    } catch (error: unknown) {
      notify('error', title, describe(error));
    }
  };
  return [
    {
      id: OPEN_SUGAR_SCRIPT,
      label: 'Open Sugar Script...',
      function: guarded('Sugar script not opened', async () => {
        const { scripts, projectsFolder, external } = options.storage('open');
        if (options.hostDialog?.available) {
          const folder = await projectsFolder();
          const chosen = await options.hostDialog.open(folder, '', SCRIPT_TYPE);
          if (chosen === null) return;
          requireScriptChoice(folder, chosen);
          // A script kept elsewhere opens as a script of its own, as one dropped on the window does.
          if (!chosen.relative) {
            await scripts.openExternal(chosen.name, await external.read(chosen.path));
            return;
          }
          await scripts.open(chosen.relative);
          return;
        }
        const picked = await options.pickScript();
        if (picked === null) return;
        await scripts.openPicked(picked.name, picked.text);
      }),
    },
    {
      id: SAVE_SUGAR_SCRIPT,
      label: 'Save Sugar Script',
      function: guarded('Sugar script not saved', async () => {
        const saved = await options.storage('save').scripts.beginSave().save();
        notify('success', 'Sugar script saved', saved.path);
      }),
    },
    {
      id: SAVE_SUGAR_SCRIPT_AS,
      label: 'Save Sugar Script As...',
      function: guarded('Sugar script not saved', async () => {
        const { scripts, projectsFolder, external } = options.storage('save');
        const save = scripts.beginSave();
        if (options.hostDialog?.available) {
          const place = await save.saveAsPlace();
          const folder = await projectsFolder();
          const chosen = await options.hostDialog.save(
            folder,
            place.folder,
            place.file,
            SCRIPT_TYPE,
          );
          if (chosen === null) return;
          requireScriptChoice(folder, chosen);
          if (!chosen.relative) {
            await save.saveElsewhere((text) => external.write(chosen.path, text));
            notify('success', 'Sugar script saved', chosen.path);
            return;
          }
          const saved = await save.saveTo(chosen.relative);
          notify('success', 'Sugar script saved', saved.path);
          return;
        }
        const file = await dialogs.promptText({
          title: 'Save Sugar Script As',
          label: 'File name',
          confirmLabel: 'Save',
          validate: projectNameError,
        });
        if (file === null) return;
        const saved = await save.saveAs(file);
        notify('success', 'Sugar script saved', saved.path);
      }),
    },
    {
      id: EXPORT_COMFY_WORKFLOW,
      label: 'Export to Comfy Workflow...',
      function: guarded('Workflow not exported', () => options.exportWorkflow()),
    },
  ];
}

/** Verify the native dialog's leaf and relative route against the full chosen path. */
function requireScriptChoice(folder: string, chosen: ProjectChoice): void {
  const path = chosen.path.replaceAll('\\', '/');
  const root = folder.replaceAll('\\', '/').replace(/\/+$/u, '') + '/';
  const relative =
    path.slice(0, root.length).toLowerCase() === root.toLowerCase() ? path.slice(root.length) : '';
  if (
    !/^(?:[a-z]:)?\//iu.test(path) ||
    path.split('/').some((segment) => segment === '.' || segment === '..') ||
    path.slice(path.lastIndexOf('/') + 1) !== chosen.name ||
    !chosen.name.toLowerCase().endsWith('.sugar') ||
    relative !== chosen.relative
  )
    throw new Error('The file dialog returned inconsistent script paths. Choose the file again.');
}
