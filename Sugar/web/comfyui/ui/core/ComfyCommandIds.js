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
/** Built-in command IDs used by SugarCubes to dispatch actions and wrap native command objects. */
export const comfyCommandIds = {
    convertToSubgraph: 'Comfy.Graph.ConvertToSubgraph',
    unpackSubgraph: 'Comfy.Graph.UnpackSubgraph',
    publishSubgraph: 'Comfy.PublishSubgraph',
    editSubgraphWidgets: 'Comfy.Graph.EditSubgraphWidgets',
    saveWorkflow: 'Comfy.SaveWorkflow',
    exitSubgraph: 'Comfy.Graph.ExitSubgraph',
    setSubgraphDescription: 'Comfy.Subgraph.SetDescription',
    setSubgraphSearchAliases: 'Comfy.Subgraph.SetSearchAliases',
    clearWorkflow: 'Comfy.ClearWorkflow',
    newBlankWorkflow: 'Comfy.NewBlankWorkflow',
    exportWorkflow: 'Comfy.ExportWorkflow',
    showSettings: 'Comfy.ShowSettingsDialog',
    queuePrompt: 'Comfy.QueuePrompt',
    openWorkflow: 'Comfy.OpenWorkflow',
    saveWorkflowAs: 'Comfy.SaveWorkflowAs',
    showCustomNodesManager: 'Comfy.Manager.CustomNodesManager.ShowCustomNodesMenu',
};
