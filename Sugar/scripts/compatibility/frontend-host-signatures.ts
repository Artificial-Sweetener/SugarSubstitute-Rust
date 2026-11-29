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
/** Recognize untyped Comfy receivers, private fields, module endpoints and native presentation tokens. */
// Native preview state and Vue internals are also read on dynamically typed host objects.
export const hostPrivateMembers = new Set([
  'imgs',
  'animatedImages',
  '_vnode',
  '__vueParentComponent',
  '__vue_app__',
  '$pinia',
  '_s',
  '__name',
  'subTree',
  'ssContent',
  'ssFallback',
]);

export const hostMember =
  /^(?:app(?:Ref|Record)?|comfyApp|litegraph|lgraphcanvas|lgraphnode|comfyAPI|graph|canvas|nodeType|nodeDef|nodeData|workflowStore|extensionManager|graphCanvas|promptQueue)$/i;
export const hostTypes =
  /^(?:Comfy(?:App(?:lication)?|Graph|Group|Node(?:Definition|Constructor)?|Widget|Input|Output|Link|Canvas|HostApi)|LiteGraphHost|LGraph(?:Canvas|Node)?)$/;
export const cssAtom =
  /(?:[#.](?:graph-canvas(?:-container)?|lg-[\w-]+|p-[\w-]+|comfy[\w-]*|graph-canvas-panel|actionbar-container|minimap-main-container|workflow-tabs-container|litecontextmenu|litegraph)|\[data-(?:testid|node-id|pc-name|p-)[^\]\n]*\]|--(?:comfy|p-|litegraph)[\w-]*)/g;
export const hostLiteral =
  /^(?:\/scripts\/|\/api\/(?!sugarcubes)|\/(?:system_stats|prompt|queue|object_info|history|view|upload|api|userdata|settings|embeddings)(?:[/?]|$)|Comfy\.|LiteGraph\.)/;
