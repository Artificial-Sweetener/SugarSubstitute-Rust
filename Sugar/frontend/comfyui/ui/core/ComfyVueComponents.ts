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
/** Identify and match component types supplied by the installed Vue host. */
import type { UnknownRecord } from '../types/common.js';

/** Component identities used to find native Vue trees and installed bundle exports. */
export const comfyVueComponent = Object.freeze({
  widgetNumber: 'WidgetInputNumber',
  widgetNumberInput: 'WidgetInputNumberInput',
  widgetNumberSlider: 'WidgetInputNumberSlider',
  widgetToggleSwitch: 'WidgetToggleSwitch',
  widgetSelect: 'WidgetSelect',
  widgetSelectDefault: 'WidgetSelectDefault',
  widgetText: 'WidgetInputText',
  widgetTextarea: 'WidgetTextarea',
  widgetDOM: 'WidgetDOM',
  widgetLegacy: 'WidgetLegacy',
  widgetLayout: 'WidgetLayoutField',
  widgetToggle: 'WidgetToggle',
  widgetColorPicker: 'WidgetColorPicker',
  graphNode: 'LGraphNode',
  graphCanvas: 'GraphCanvas',
  nodeWidgets: 'NodeWidgets',
  nodeFooter: 'NodeFooter',
  nodeHeader: 'NodeHeader',
  nodeBadge: 'NodeBadge',
  nodeBadges: 'NodeBadges',
  nodeSlots: 'NodeSlots',
  nodeContent: 'NodeContent',
  livePreview: 'LivePreview',
  scrubableNumberInput: 'ScrubableNumberInput',
  inputNumber: 'InputNumber',
  workflowTab: 'WorkflowTab',
  contextMenuRoot: 'ContextMenuRoot',
  workflowActionsList: 'WorkflowActionsList',
  menuItems: 'MenuItems',
  contextMenuContent: 'ContextMenuContent',
  primeSelect: 'Select',
  singleSelect: 'SingleSelect',
  appSingleSelect: 'AppSingleSelect',
  tagEditor: 'TagEditor',
  tagsInput: 'TagsInput',
  tagsInputInput: 'TagsInputInput',
  tagsInputItem: 'TagsInputItem',
  tagsInputItemDelete: 'TagsInputItemDelete',
  tagsInputItemText: 'TagsInputItemText',
  primeAutoComplete: 'AutoComplete',
} as const);

/** Match mounted nodes and widget exports, reading the compiled Vue name first. */
export function matchesComfyVueComponent(type: UnknownRecord | null, name: string): boolean {
  return type?.__name === name || type?.name === name;
}

/** PrimeVue's installed module advertises the public name before the compiled name. */
export function matchesComfyPrimeComponent(type: UnknownRecord, name: string): boolean {
  return type.name === name || type.__name === name;
}

/** Vue tree queries validate each name and then read its current value for membership. */
export function matchesComfyVueComponentSet(
  type: UnknownRecord,
  names: ReadonlySet<string>,
): boolean {
  return (
    (typeof type.__name === 'string' && names.has(type.__name)) ||
    (typeof type.name === 'string' && names.has(type.name))
  );
}
