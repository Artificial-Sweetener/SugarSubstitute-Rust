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
/** Prove capability boundaries and reversible native field grouping. */
import {
  checkedComfyWidgetOptions,
  updateComfyPresentationOptions,
} from '../../../frontend/comfyui/ui/graph/ComfyWidgetOptions.js';
import { comfyProjectedWidget } from '../../../frontend/comfyui/ui/surface/ComfyProjectedWidget.js';
import {
  NATIVE_FIELD_COMPONENTS,
  classifyNativeField,
} from '../../../frontend/comfyui/ui/surface/appearance/NativeFieldPresentation.js';
import { afterEach, expect, test } from '@jest/globals';
import { NativeCardAdapter } from '../../../frontend/comfyui/ui/surface/appearance/NativeCardAdapter.js';
import type { UnknownRecord } from '../../../frontend/comfyui/ui/types/common.js';
import {
  registerNativeWidgetMount,
  releaseNativeWidgetMount,
} from '../../../frontend/comfyui/ui/surface/NativeWidgetMountBoundary.js';

afterEach(() => document.body.replaceChildren());

test('retains live native widget presentation through disconnection until its mount is released', () => {
  const adapter = new NativeCardAdapter();
  const root = document.createElement('div');
  root.className = 'sugarcubes-native-widget';
  const trigger = document.createElement('button');
  root.append(trigger);
  document.body.append(root);
  registerNativeWidgetMount(root, { vnode: {}, seed: null });
  adapter.annotateWidget(root);
  root.remove();
  adapter.endBatch();
  expect(root.hasAttribute('data-sc-style-node')).toBe(true);
  document.body.append(root);
  expect(root.querySelector('button')).toBe(trigger);
  expect(root.hasAttribute('data-sc-style-node')).toBe(true);
  releaseNativeWidgetMount(root);
  root.remove();
  adapter.endBatch();
  expect(root.hasAttribute('data-sc-style-node')).toBe(false);
  adapter.clear();
});

test('retains a relation control temporarily detached while another native field is reconciled', () => {
  const adapter = new NativeCardAdapter();
  const first = document.createElement('div');
  const second = document.createElement('div');
  first.className = second.className = 'sugarcubes-native-widget';
  const trigger = document.createElement('button');
  first.append(trigger);
  document.body.append(first, second);
  adapter.annotateWidget(first);
  first.remove();
  adapter.annotateWidget(second);
  document.body.append(first);
  adapter.endBatch();
  expect(first.hasAttribute('data-sc-style-node')).toBe(true);
  expect(first.querySelector('button')).toBe(trigger);
  second.remove();
  adapter.endBatch();
  expect(second.hasAttribute('data-sc-style-node')).toBe(false);
  adapter.clear();
});

test('releases detached native annotations on an empty retirement batch', () => {
  const root = document.createElement('div');
  root.className = 'lg-node';
  document.body.append(root);
  const adapter = new NativeCardAdapter();
  adapter.annotate(root);
  expect(root.hasAttribute('data-sc-style-node')).toBe(true);
  root.remove();
  adapter.endBatch();
  expect(root.hasAttribute('data-sc-style-node')).toBe(false);
});

test.each([false, true])(
  'owns only this graph card’s native port section in masonry=%s',
  (masonry) => {
    const surface = document.createElement('div');
    if (masonry) surface.className = 'sugarcubes-cube-face__node-card';
    const mount = document.createElement('div');
    mount.className = 'sugarcubes-native-node-card';
    const root = document.createElement('div');
    root.className = 'lg-node';
    const slots = document.createElement('div');
    const port = document.createElement('div');
    port.className = 'lg-slot';
    slots.append(port);
    const fields = document.createElement('div');
    const field = document.createElement('div');
    fields.append(field);
    const nested = document.createElement('div');
    nested.className = 'lg-node';
    const nestedSlots = document.createElement('div');
    nested.append(nestedSlots);
    root.append(slots, fields, nested);
    mount.append(root);
    surface.append(mount);
    document.body.append(surface);
    Object.assign(mount, {
      _vnode: vnode('LGraphNode', root, [
        vnode('NodeSlots', slots, []),
        vnode('NodeWidgets', fields, []),
        vnode('LGraphNode', nested, [vnode('NodeSlots', nestedSlots, [])]),
      ]),
    });
    const adapter = new NativeCardAdapter();
    adapter.annotate(root);
    expect(slots.hasAttribute('data-sc-style-ports')).toBe(!masonry);
    expect(nestedSlots.hasAttribute('data-sc-style-ports')).toBe(false);
    expect(port.parentElement).toBe(slots);
    field.hidden = true;
    adapter.annotate(root);
    expect(slots.hasAttribute('data-sc-style-ports')).toBe(false);
    field.hidden = false;
    adapter.annotate(root);
    port.remove();
    adapter.annotate(root);
    expect(slots.hasAttribute('data-sc-style-ports')).toBe(false);
    slots.append(port);
    adapter.annotate(root);
    adapter.clear();
    expect(slots.hasAttribute('data-sc-style-ports')).toBe(false);
    expect(port.parentElement).toBe(slots);
  },
);

test('retains identical annotations and removes only properties whose field ownership changed', () => {
  const mount = document.createElement('div');
  mount.className = 'sugarcubes-native-node-card';
  const root = document.createElement('div');
  root.className = 'lg-node';
  const fields = document.createElement('div');
  const row = document.createElement('div');
  const control = document.createElement('div');
  control.append(document.createElement('input'));
  row.append(control);
  fields.append(row);
  root.append(fields);
  mount.append(root);
  document.body.append(mount);
  const widgets = vnode('NodeWidgets', fields, [
    vnode('WidgetInputText', control, [], { widget: { name: 'text' } }),
  ]);
  Object.assign(mount, { _vnode: vnode('LGraphNode', root, [widgets]) });
  const adapter = new NativeCardAdapter();
  adapter.annotate(root);
  const observer = new MutationObserver(() => undefined);
  observer.observe(root, { attributes: true, subtree: true });
  adapter.annotate(root);
  expect(observer.takeRecords()).toHaveLength(0);
  Object.assign(widgets, { component: { subTree: { el: fields, children: [] } } });
  adapter.annotate(root);
  expect(row.hasAttribute('data-sc-style-row')).toBe(false);
  expect(row.style.getPropertyValue('--sc-field-column')).toBe('');
  expect(control.hasAttribute('data-sc-style-control')).toBe(false);
  expect(root.hasAttribute('data-sc-style-node')).toBe(true);
  observer.disconnect();
  adapter.clear();
});

/** Model only the mounted Vue properties consumed at the host boundary. */
function vnode(
  name: string,
  element: HTMLElement,
  children: UnknownRecord[],
  props: UnknownRecord = {},
): UnknownRecord {
  return { type: { __name: name }, component: { props, subTree: { el: element, children } } };
}

test('groups core fields and releases their annotations when replaced by a custom component', () => {
  const mount = document.createElement('div');
  mount.className = 'sugarcubes-native-node-card';
  const root = document.createElement('div');
  root.className = 'lg-node';
  const fields = document.createElement('div');
  root.append(fields);
  mount.append(root);
  document.body.append(mount);
  const controls: HTMLElement[] = [];
  const nodes = ['steps', 'cfg', 'special'].map((name) => {
    const row = document.createElement('div');
    const control = document.createElement('div');
    const label = document.createElement('span');
    label.dataset.testid = 'widget-layout-field-label';
    label.textContent = name;
    const input = document.createElement('input');
    input.value = '<img src=x>';
    input.style.backgroundColor = 'rgb(12, 34, 56)';
    control.append(label, input);
    row.append(control);
    fields.append(row);
    controls.push(control);
    return vnode(
      name === 'special' ? 'WidgetDOM' : 'WidgetInputNumber',
      control,
      [vnode('WidgetLayoutField', control, [])],
      { widget: { name } },
    );
  });
  Object.assign(mount, {
    _vnode: vnode('LGraphNode', root, [vnode('NodeWidgets', fields, nodes)]),
  });
  const adapter = new NativeCardAdapter();
  const card = adapter.annotate(root);
  expect(card.labelElements.map((label) => label.textContent)).toEqual(['steps', 'cfg']);
  expect(fields.children[0]?.getAttribute('data-sc-style-span')).toBe('1');
  expect(fields.children[1]?.getAttribute('style')).toContain('--sc-field-column: 2');
  expect(fields.children[1]?.getAttribute('data-sc-style-column')).toBe('2');
  expect(controls[2]?.hasAttribute('data-sc-style-control')).toBe(false);
  const hidden = fields.children[1];
  if (!(hidden instanceof HTMLElement)) throw new Error('Second native field missing');
  const nativeInput = controls[0]?.querySelector('input');
  hidden.setAttribute('data-sc-search-field-hidden', '');
  adapter.annotate(root);
  expect(fields.children[0]?.getAttribute('data-sc-style-span')).toBe('2');
  expect(controls[0]?.querySelector('input')).toBe(nativeInput);
  hidden.removeAttribute('data-sc-search-field-hidden');
  adapter.annotate(root);
  expect(fields.children[0]?.getAttribute('data-sc-style-span')).toBe('1');
  const first = nodes[0];
  if (!first) throw new Error('Fixture component missing');
  first.type = { __name: 'WidgetDOM' };
  adapter.annotate(root);
  expect(controls[0]?.hasAttribute('data-sc-style-control')).toBe(false);
  expect(fields.children[0]?.hasAttribute('data-sc-style-row')).toBe(false);
  expect(fields.children[1]?.getAttribute('data-sc-style-span')).toBe('2');
  adapter.clear();
  expect(root.hasAttribute('data-sc-style-node')).toBe(false);
  expect(fields.querySelector('[data-sc-style-control]')).toBeNull();
  expect(fields.querySelector('[data-sc-style-column]')).toBeNull();
  expect(fields.querySelector('input')?.value).toBe('<img src=x>');
  expect(fields.querySelector('input')?.style.backgroundColor).toBe('rgb(12, 34, 56)');
  expect(fields.querySelector('img')).toBeNull();
});

test.each([[], {}])(
  'reads widgetless and advanced-only collapse capability from native widgets %j',
  (widgets) => {
    const mount = document.createElement('div');
    mount.className = 'sugarcubes-native-node-card';
    const root = document.createElement('div');
    root.className = 'lg-node';
    const footer = document.createElement('div');
    root.append(footer);
    mount.append(root);
    document.body.append(mount);
    const footerVNode = vnode('NodeFooter', footer, [], { showAdvancedInputsButton: false });
    Object.assign(mount, {
      _vnode: vnode('LGraphNode', root, [footerVNode], { nodeData: { widgets } }),
    });
    const adapter = new NativeCardAdapter();
    expect(adapter.annotate(root).canCollapse).toBe(false);
    const component = footerVNode.component;
    if (!component || typeof component !== 'object' || !('props' in component))
      throw new Error('Footer fixture missing');
    Object.assign(component.props ?? {}, { showAdvancedInputsButton: true });
    expect(adapter.annotate(root).canCollapse).toBe(true);
    adapter.clear();
  },
);

test.each(['WidgetSelect', 'WidgetDOM'])(
  'annotates the native default combo frame only within %s boundaries and restores it',
  (componentName) => {
    const mount = document.createElement('div');
    mount.className = 'sugarcubes-native-node-card';
    const root = document.createElement('div');
    root.className = 'lg-node';
    const fields = document.createElement('div');
    const row = document.createElement('div');
    const control = document.createElement('div');
    const frame = document.createElement('div');
    frame.setAttribute('data-capture-wheel', 'true');
    const layout = document.createElement('div');
    const trigger = document.createElement('button');
    trigger.dataset.testid = 'widget-select-default-trigger';
    trigger.textContent = '<literal selection>';
    frame.append(trigger);
    layout.append(frame);
    control.append(layout);
    row.append(control);
    fields.append(row);
    root.append(fields);
    mount.append(root);
    document.body.append(mount);
    Object.assign(mount, {
      _vnode: vnode('LGraphNode', root, [
        vnode('NodeWidgets', fields, [
          vnode(componentName, control, [vnode('WidgetLayoutField', layout, [])], {
            widget: { name: 'sampler_name' },
          }),
        ]),
      ]),
    });
    const adapter = new NativeCardAdapter();
    adapter.annotate(root);
    expect(frame.hasAttribute('data-sc-style-combo-frame')).toBe(componentName === 'WidgetSelect');
    expect(frame.hasAttribute('data-sc-style-edit-frame')).toBe(componentName === 'WidgetSelect');
    expect(layout.hasAttribute('data-sc-style-combo-layout')).toBe(
      componentName === 'WidgetSelect',
    );
    adapter.clear();
    expect(frame.hasAttribute('data-sc-style-combo-frame')).toBe(false);
    expect(frame.hasAttribute('data-sc-style-edit-frame')).toBe(false);
    expect(layout.hasAttribute('data-sc-style-combo-layout')).toBe(false);
    expect(trigger.textContent).toBe('<literal selection>');
    expect(trigger.children).toHaveLength(0);
  },
);

test('does not claim an embedded Cube card advanced toggle from its enclosing native node', () => {
  const mount = document.createElement('div');
  mount.className = 'sugarcubes-native-node-card';
  const root = document.createElement('div');
  root.className = 'lg-node';
  const ownFields = document.createElement('div');
  const embedded = document.createElement('div');
  embedded.className = 'lg-node';
  const fields = document.createElement('div');
  fields.dataset.scStyleFields = '';
  const button = document.createElement('button');
  button.dataset.testid = 'advanced-inputs-button';
  embedded.append(fields, button);
  root.append(ownFields, embedded);
  mount.append(root);
  document.body.append(mount);
  Object.assign(mount, {
    _vnode: vnode('LGraphNode', root, [vnode('NodeWidgets', ownFields, [])]),
  });
  const adapter = new NativeCardAdapter();
  expect(adapter.annotate(root).advanced).toBeNull();
  expect(button.isConnected).toBe(true);
  expect(fields.dataset.scStyleFields).toBe('');
  adapter.clear();
});

test('recognizes the original field layouts in order and leaves nested, custom and unknown components alone', () => {
  const expected = [
    'WidgetInputNumber',
    'WidgetInputNumberInput',
    'WidgetInputNumberSlider',
    'WidgetToggleSwitch',
    'WidgetSelect',
    'WidgetInputText',
    'WidgetTextarea',
    'WidgetColorPicker',
  ];
  expect(NATIVE_FIELD_COMPONENTS).toEqual(expected);
  for (const component of expected) {
    expect(classifyNativeField({ name: 'field', component })).toBe(
      component === 'WidgetTextarea' ? 'multiline' : 'scalar',
    );
  }
  for (const component of [
    'WidgetSelectDefault',
    'WidgetDOM',
    'WidgetLegacy',
    'WidgetToggle',
    'WidgetInputNumberCustom',
    'Other',
  ]) {
    expect(classifyNativeField({ name: 'field', component })).toBeNull();
  }
});

test('projected fields preserve native prop and option identity across getter replacements', () => {
  const replacement = Object.assign([], { label: 'replacement' });
  let propReads = 0;
  const props = Object.create({
    get widget() {
      return ++propReads === 1 ? {} : replacement;
    },
  }) as { widget?: unknown };
  expect(comfyProjectedWidget({ props })).toBe(replacement);
  expect(propReads).toBe(2);
  expect(comfyProjectedWidget({ props: { widget: false } })).not.toBe(
    comfyProjectedWidget({ props: {} }),
  );
  const discarded = {};
  const retained = { serialize: true, title: 'before' };
  let optionReads = 0;
  const widget = {
    get options() {
      return ++optionReads === 1 ? discarded : retained;
    },
  };
  updateComfyPresentationOptions(widget, { title: 'after' });
  expect(optionReads).toBe(2);
  expect(discarded).toEqual({});
  expect(retained).toEqual({ serialize: false, title: 'after' });
  expect(() => updateComfyPresentationOptions({ options: false }, {})).toThrow(
    'Comfy native field options are unavailable.',
  );
  expect(checkedComfyWidgetOptions({ options: 0 })).not.toBe(checkedComfyWidgetOptions({}));
  let changingReads = 0;
  expect(
    checkedComfyWidgetOptions({
      get options() {
        return ++changingReads === 1 ? [] : null;
      },
    }),
  ).toBeNull();
  expect(changingReads).toBe(2);
});

test('a card states its own chin and the field rows it or a card nested in it holds', () => {
  const card = (): { root: HTMLElement; inner: HTMLElement; fields: HTMLElement } => {
    const root = document.createElement('div');
    root.className = 'lg-node';
    const inner = document.createElement('div');
    inner.dataset.testid = 'node-inner-wrapper';
    const fields = document.createElement('div');
    inner.append(fields);
    root.append(inner);
    return { root, inner, fields };
  };
  const outer = card();
  const nested = card();
  const row = document.createElement('div');
  const control = document.createElement('div');
  row.append(control);
  nested.fields.append(row);
  const chin = document.createElement('div');
  chin.append(document.createElement('button'));
  nested.inner.after(chin);
  const mounted = ({ root }: { root: HTMLElement }): HTMLElement => {
    const element = document.createElement('div');
    element.className = 'sugarcubes-native-node-card';
    element.append(root);
    return element;
  };
  const mount = mounted(outer);
  const nestedMount = mounted(nested);
  outer.inner.append(nestedMount);
  document.body.append(mount);
  const widget = vnode('WidgetInputNumber', control, [vnode('WidgetLayoutField', control, [])], {
    widget: { name: 'steps' },
  });
  const nestedNode = vnode('LGraphNode', nested.root, [
    vnode('NodeWidgets', nested.fields, [widget]),
  ]);
  Object.assign(mount, {
    _vnode: vnode('LGraphNode', outer.root, [vnode('NodeWidgets', outer.fields, [])]),
  });
  Object.assign(nestedMount, { _vnode: nestedNode });
  const adapter = new NativeCardAdapter();
  const present = (): boolean[][] => {
    adapter.annotate(outer.root);
    adapter.annotate(nested.root);
    adapter.endBatch();
    return [outer.root, nested.root].map((root) =>
      ['chin', 'rows'].map((name) => root.hasAttribute(`data-sc-style-${name}`)),
    );
  };
  expect(present()).toEqual([
    [false, true],
    [true, true],
  ]);
  chin.remove();
  widget.type = { __name: 'WidgetDOM' };
  expect(present()).toEqual([
    [false, false],
    [false, false],
  ]);
  widget.type = { __name: 'WidgetInputNumber' };
  expect(present()[0]).toEqual([false, true]);
  adapter.clear();
  expect(document.querySelector('[data-sc-style-rows], [data-sc-style-chin]')).toBeNull();
});

test('styles the fields a host draws in lists of their own like the card’s own fields', () => {
  const mount = document.createElement('div');
  mount.className = 'sugarcubes-native-node-card';
  const root = document.createElement('div');
  root.className = 'lg-node';
  const own = document.createElement('div');
  const lists = document.createElement('div');
  lists.className = 'sugarcubes-forwarded-fields';
  const forwarded = document.createElement('div');
  lists.append(forwarded);
  root.append(own, lists);
  mount.append(root);
  document.body.append(mount);
  Object.assign(mount, { _vnode: vnode('LGraphNode', root, [vnode('NodeWidgets', own, [])]) });
  Object.assign(lists, { _vnode: vnode('NodeWidgets', forwarded, []) });
  const adapter = new NativeCardAdapter();
  adapter.annotate(root);
  expect(own.hasAttribute('data-sc-style-fields')).toBe(true);
  expect(forwarded.hasAttribute('data-sc-style-fields')).toBe(true);
  adapter.clear();
});
