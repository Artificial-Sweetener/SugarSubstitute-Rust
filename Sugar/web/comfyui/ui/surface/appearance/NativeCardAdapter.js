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
/** Identify native Vue presentation boundaries without touching custom widget internals. */
import { mountedVueComponent, mountedVueProps, } from '../ComfyMountedComponent.js';
import { mountedCardNodeData } from '../ComfyNodeCardProps.js';
import { checkedComfyWidgetOptions } from '../../graph/ComfyWidgetOptions.js';
import { comfyProjectedWidget, comfyWidgetUserHeight } from '../ComfyProjectedWidget.js';
import { COMFY_SLOT } from '../../core/ComfyVueSlotElements.js';
import { comfySelectFrame, findComfySelectTrigger } from '../../core/ComfyWidgetSelect.js';
import { comfyVueComponent } from '../../core/ComfyVueComponents.js';
import { COMFY_CARD_ACTIONS, COMFY_CARD_FIELDS, COMFY_NODE_CARD, COMFY_NUMBER_FIELD, COMFY_NODE_TITLE_TEXT, hasComfyCardChin, } from '../../core/ComfyNodeCardLandmarks.js';
import { isRecord } from '../../types/common.js';
import { ComfyNodeVNodeIndex, findVueComponents, findMountedNodeVNode, findNativeNodeVNode, resolveVueElement, } from '../ComfyVueTree.js';
import { classifyNativeField, planNativeFields, NATIVE_FIELD_COMPONENTS, } from './NativeFieldPresentation.js';
import { readNativeNumericField } from './ComfyNativeNumericField.js';
import { resolveNativeFieldForm } from './NativeFieldForm.js';
import { ComfyNativeSeedControlAdapter } from './ComfyNativeSeedControl.js';
import { comfyCardFieldTrees } from '../ComfyForwardedFieldLists.js';
import { readNativeWidgetMount } from '../NativeWidgetMountBoundary.js';
import { NativeCardAnnotations } from './NativeCardAnnotations.js';
import { NativeCardRows } from './NativeCardRows.js';
import { NativeGrowingRows } from './NativeGrowingRows.js';
const customWidgetComponents = [
    comfyVueComponent.widgetDOM,
    comfyVueComponent.widgetLegacy,
];
/** Own removable annotations on recognized Comfy component roots only. */
export class NativeCardAdapter {
    #annotations = new NativeCardAnnotations();
    #rows = new NativeCardRows();
    #growing = new NativeGrowingRows();
    #vnodes = new WeakMap();
    #graphNodes = new Map();
    #seeds;
    /** Resolve native execution controls through the supplied Comfy application boundary. */
    constructor(app = null, reuse, exact) {
        this.#seeds = new ComfyNativeSeedControlAdapter(app, reuse, exact);
    }
    /** Index graph component roots once for a coalesced host update. */
    beginBatch(roots) {
        this.#seeds.beginBatch();
        const unresolved = roots.filter((root) => {
            if (this.#vnodes.has(root))
                return false;
            const vnode = findMountedNodeVNode(root);
            if (vnode)
                this.#vnodes.set(root, vnode);
            return !vnode;
        });
        const nodes = new ComfyNodeVNodeIndex();
        for (const root of unresolved) {
            const vnode = nodes.resolve(root);
            if (vnode)
                this.#graphNodes.set(root, vnode);
        }
    }
    /** Release the graph index so detached application trees are not retained. */
    endBatch() {
        this.#annotations.prune();
        this.#rows.settle();
        this.#growing.prune();
        this.#graphNodes.clear();
        this.#seeds.endBatch();
    }
    /**
     * Annotate toolbar widgets through the same component and numeric boundaries as node fields.
     * A widget standing alone takes a node's field styling and is never a card: only `annotate`
     * marks the card whose surface is painted.
     */
    annotateWidget(root) {
        const annotated = this.#annotations.begin(root);
        mark(root, 'node', annotated);
        const boundary = readNativeWidgetMount(root);
        const numericFields = [];
        const seedFields = [];
        const labelElements = [];
        const descriptor = resolveFieldDescriptor(root, indexFieldComponents(boundary?.vnode ?? {}), annotated, numericFields, labelElements, seedFields, this.#seeds);
        if (descriptor) {
            if (!root.hasAttribute('data-sc-choice-inline'))
                mark(root, 'row', annotated);
            annotated.attribute(root, 'data-sc-style-widget', descriptor.component);
        }
        if (boundary?.seed && numericFields[0])
            seedFields.push({ numeric: numericFields[0], control: boundary.seed });
        annotated.commit();
        this.#rows.changed(root);
        return {
            root,
            body: null,
            fields: descriptor ? [descriptor] : [],
            numericFields,
            seedFields,
            labelElements,
            header: null,
            collapsed: false,
            canCollapse: false,
            advanced: null,
        };
    }
    /** Mark one live card and its positively identified native field rows. */
    annotate(root) {
        const annotated = this.#annotations.begin(root);
        mark(root, 'node', annotated);
        mark(root, 'card', annotated);
        if (hasComfyCardChin(root))
            mark(root, 'chin', annotated);
        const vnode = this.#vnodes.get(root) ?? this.#graphNodes.get(root) ?? findNativeNodeVNode(root);
        if (vnode)
            this.#vnodes.set(root, vnode);
        const descriptors = [];
        const numericFields = [];
        const seedFields = [];
        const labelElements = [];
        const lists = comfyCardFieldTrees(root, vnode).flatMap((tree) => findVueComponents(tree, comfyVueComponent.nodeWidgets));
        for (const widgets of lists) {
            const container = resolveVueElement(widgets);
            if (!container || container.closest(COMFY_NODE_CARD) !== root)
                continue;
            mark(container, 'fields', annotated);
            const containerFields = [];
            const candidates = indexFieldComponents(widgets);
            // Only graph rows share a node's remaining height. Projected cards size to their content.
            if (root.dataset.cubeFacePresentation !== 'true')
                this.#growing.follow(container, growingRows(container, candidates));
            const rows = new Map();
            for (const child of Array.from(container.children)) {
                if (!(child instanceof HTMLElement))
                    continue;
                const descriptor = resolveFieldDescriptor(child, candidates, annotated, numericFields, labelElements, seedFields, this.#seeds);
                const advanced = candidates.some(({ vnode: candidate }) => {
                    const component = mountedVueComponent(candidate);
                    const widget = comfyProjectedWidget(component);
                    const options = checkedComfyWidgetOptions(widget);
                    const element = resolveVueElement(candidate);
                    return options.advanced === true && element !== null && child.contains(element);
                });
                if (advanced)
                    mark(child, 'advanced-row', annotated);
                if (!descriptor) {
                    containerFields.push({ name: '', component: '' });
                    continue;
                }
                if (!child.hasAttribute('data-sc-search-field-hidden'))
                    containerFields.push(descriptor);
                rows.set(descriptor.name, child);
            }
            descriptors.push(...containerFields);
            for (const placement of planNativeFields(containerFields)) {
                const row = rows.get(placement.name);
                if (!row)
                    continue;
                mark(row, 'row', annotated);
                annotated.attribute(row, 'data-sc-style-kind', placement.kind);
                annotated.attribute(row, 'data-sc-style-span', String(placement.span));
                annotated.attribute(row, 'data-sc-style-column', String(placement.column));
                annotated.attribute(row, 'data-sc-style-widget', containerFields.find((field) => field.name === placement.name)?.component ?? '');
                annotated.style(row, '--sc-field-row', String(placement.row));
                annotated.style(row, '--sc-field-column', String(placement.column));
                annotated.style(row, '--sc-field-span', String(placement.span));
            }
        }
        const headerVNode = findVueComponents(vnode, comfyVueComponent.nodeHeader)[0];
        const header = headerVNode ? resolveVueElement(headerVNode) : null;
        const title = header?.querySelector(COMFY_NODE_TITLE_TEXT);
        if (title)
            labelElements.push(title);
        const headerComponent = headerVNode == null ? {} : mountedVueComponent(headerVNode);
        const headerProps = mountedVueProps(headerComponent);
        const nodeComponent = vnode == null ? {} : mountedVueComponent(vnode);
        const nodeProps = mountedVueProps(nodeComponent);
        const nodeData = mountedCardNodeData(nodeProps);
        const footer = findVueComponents(vnode, comfyVueComponent.nodeFooter)[0];
        const footerComponent = footer == null ? {} : mountedVueComponent(footer);
        const footerProps = mountedVueProps(footerComponent);
        const button = [...root.querySelectorAll(COMFY_CARD_ACTIONS.advancedInputs)].find((element) => element.closest(COMFY_NODE_CARD) === root) ?? null;
        const fields = [...root.querySelectorAll('[data-sc-style-fields]')].find((element) => element.closest(COMFY_NODE_CARD) === root) ?? null;
        const visibleFields = Array.from(fields?.children ?? []).some((child) => child instanceof HTMLElement && !child.hidden && child.style.display !== 'none');
        if (visibleFields && !root.closest('.sugarcubes-cube-face__node-card')) {
            for (const slots of findVueComponents(vnode, comfyVueComponent.nodeSlots)) {
                const container = resolveVueElement(slots);
                if (container?.closest(COMFY_NODE_CARD) === root && container.querySelector(COMFY_SLOT))
                    mark(container, 'ports', annotated);
            }
        }
        annotated.commit();
        this.#rows.changed(root);
        return {
            root,
            header,
            collapsed: headerProps.collapsed === true,
            canCollapse: root.dataset.cubeFacePresentation === 'true'
                ? root.querySelector(COMFY_CARD_ACTIONS.collapse)?.disabled !== true
                : // A host that keeps a node's fields in its widget store gives the card no list of
                    // them: the card then has fields when it shows any, or is collapsed over them.
                    ('widgets' in nodeData
                        ? hasNativeWidgets(nodeData.widgets)
                        : fields !== null || headerProps.collapsed === true) ||
                        footerProps.showAdvancedInputsButton === true,
            advanced: button && fields
                ? { button, fields, expanded: footerProps.showAdvancedState === true }
                : null,
            body: root.querySelector(COMFY_CARD_FIELDS.body),
            fields: descriptors,
            numericFields,
            seedFields,
            labelElements,
        };
    }
    /** Remove only owned annotations, preserving host and custom inline style changes. */
    clear() {
        this.#annotations.clear();
        this.#rows.clear();
        this.#growing.clear();
        this.endBatch();
    }
}
/** Read both native graph widget dictionaries and projected widget arrays. */
function hasNativeWidgets(widgets) {
    return Array.isArray(widgets)
        ? widgets.length > 0
        : isRecord(widgets) && Object.keys(widgets).length > 0;
}
/** Track annotations so turning the theme off restores host ownership exactly. */
function mark(element, name, annotated) {
    annotated.attribute(element, `data-sc-style-${name}`);
}
/** Read a core widget's identity and annotate its native layout, excluding DOM/custom bridges. */
function resolveFieldDescriptor(row, candidates, annotated, numericFields, labelElements, seedFields, seeds) {
    const contains = (vnode) => {
        const element = resolveVueElement(vnode);
        return element !== null && row.contains(element);
    };
    if (candidates.some(({ name, vnode }) => customWidgetComponents.includes(name) && contains(vnode)))
        return null;
    for (const { name, vnode } of candidates) {
        if (!NATIVE_FIELD_COMPONENTS.includes(name) || !contains(vnode))
            continue;
        const component = mountedVueComponent(vnode);
        const widget = comfyProjectedWidget(component);
        if (typeof widget.name !== 'string')
            continue;
        const descriptor = { name: widget.name, component: name };
        if (!classifyNativeField(descriptor))
            continue;
        const control = resolveVueElement(vnode);
        const layoutVNode = findVueComponents(vnode, comfyVueComponent.widgetLayout)[0];
        const layout = layoutVNode ? resolveVueElement(layoutVNode) : null;
        const form = control ? resolveNativeFieldForm(row, control, layout) : null;
        if (control) {
            mark(control, 'control', annotated);
            const input = control.querySelector('input:not([type="checkbox"]), textarea');
            const frame = name === comfyVueComponent.widgetTextarea
                ? control
                : name.startsWith(comfyVueComponent.widgetNumber)
                    ? input?.closest(`div[aria-label], ${COMFY_NUMBER_FIELD}`)
                    : name === comfyVueComponent.widgetText
                        ? input?.parentElement
                        : name === comfyVueComponent.widgetSelect
                            ? comfySelectFrame(findComfySelectTrigger(control))
                            : null;
            if (frame && control.contains(frame))
                mark(frame, 'edit-frame', annotated);
            if (name === comfyVueComponent.widgetSelect && frame && control.contains(frame)) {
                mark(frame, 'combo-frame', annotated);
                // A field framing its own label is the combo's labelled frame.
                const comboLayout = form?.inlineLabel ? control : layout;
                if (comboLayout)
                    mark(comboLayout, 'combo-layout', annotated);
            }
        }
        if (form) {
            mark(form.layout, 'layout', annotated);
            mark(form.value, 'value', annotated);
            if (form.caption)
                mark(form.caption, 'caption', annotated);
            if (form.inlineLabel) {
                mark(form.inlineLabel, 'inline-label', annotated);
                const frame = form.inlineLabel.parentElement;
                if (frame)
                    mark(frame, 'inline-frame', annotated);
                labelElements.push(form.inlineLabel);
            }
            else {
                const label = form.layout.querySelector(COMFY_CARD_FIELDS.label);
                if (label)
                    labelElements.push(label);
            }
        }
        if (name.startsWith(comfyVueComponent.widgetNumber) && form) {
            const numeric = readNativeNumericField(row, vnode, form.value);
            if (numeric) {
                numericFields.push(numeric);
                const control = seeds.read(widget, numeric.precision);
                if (control)
                    seedFields.push({ numeric, control });
            }
        }
        return descriptor;
    }
    return null;
}
/** The rows of a field list with the height each one's user chose, read from the row's field. */
function growingRows(list, candidates) {
    return Array.from(list.children)
        .filter((child) => child instanceof HTMLElement)
        .map((element) => {
        const field = candidates.find(({ vnode }) => element.contains(resolveVueElement(vnode)));
        return {
            element,
            userHeight: () => (field ? comfyWidgetUserHeight(mountedVueComponent(field.vnode)) : null),
        };
    });
}
/** Discover native and custom bridge capabilities once per widget container. */
function indexFieldComponents(widgets) {
    return [...NATIVE_FIELD_COMPONENTS, ...customWidgetComponents].flatMap((name) => findVueComponents(widgets, name).map((vnode) => ({ name, vnode })));
}
