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
/** Describe the prompt scenes one generation runs, independently of prompt text and host graphs. */
const immutableRuns = new WeakSet();
/** Freeze the authored list once, so a hundred receipts can safely share the same hundred titles. */
export function freezeWorkflowSceneRun(run) {
    if (immutableRuns.has(run))
        return run;
    const snapshot = Object.freeze({
        id: run.id,
        scenes: Object.freeze(run.scenes.map(({ key, title, order }) => Object.freeze({ key, title, order }))),
    });
    immutableRuns.add(snapshot);
    return snapshot;
}
/** Copy a scene membership so neither callers nor later runs can change accepted routing. */
export function freezeWorkflowSceneMember(member) {
    return Object.freeze({ key: member.key, run: freezeWorkflowSceneRun(member.run) });
}
