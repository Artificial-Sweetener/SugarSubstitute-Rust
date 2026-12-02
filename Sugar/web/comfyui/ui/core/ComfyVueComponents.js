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
});
/** Match mounted nodes and widget exports, reading the compiled Vue name first. */
export function matchesComfyVueComponent(type, name) {
    return type?.__name === name || type?.name === name;
}
/** PrimeVue's installed module advertises the public name before the compiled name. */
export function matchesComfyPrimeComponent(type, name) {
    return type.name === name || type.__name === name;
}
/** Vue tree queries validate each name and then read its current value for membership. */
export function matchesComfyVueComponentSet(type, names) {
    return ((typeof type.__name === 'string' && names.has(type.__name)) ||
        (typeof type.name === 'string' && names.has(type.name)));
}
