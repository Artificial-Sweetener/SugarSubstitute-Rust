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
/** The extension the host's dialog offers, without its dot. */
const SCRIPT_TYPE = 'sugar';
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
export function projectCommands(options) {
    const { dialogs, notify, describe } = options;
    /** Run one action; a failure is told to the person under the action's own title. */
    const guarded = (title, action) => async () => {
        try {
            await action();
        }
        catch (error) {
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
                    if (chosen === null)
                        return;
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
                if (picked === null)
                    return;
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
                    const chosen = await options.hostDialog.save(folder, place.folder, place.file, SCRIPT_TYPE);
                    if (chosen === null)
                        return;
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
                if (file === null)
                    return;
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
function requireScriptChoice(folder, chosen) {
    const path = chosen.path.replaceAll('\\', '/');
    const root = folder.replaceAll('\\', '/').replace(/\/+$/u, '') + '/';
    const relative = path.slice(0, root.length).toLowerCase() === root.toLowerCase() ? path.slice(root.length) : '';
    if (!/^(?:[a-z]:)?\//iu.test(path) ||
        path.split('/').some((segment) => segment === '.' || segment === '..') ||
        path.slice(path.lastIndexOf('/') + 1) !== chosen.name ||
        !chosen.name.toLowerCase().endsWith('.sugar') ||
        relative !== chosen.relative)
        throw new Error('The file dialog returned inconsistent script paths. Choose the file again.');
}
