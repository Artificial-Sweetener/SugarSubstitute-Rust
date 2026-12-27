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
/** Safeguard native widget ownership, connection protection and nested-card isolation. */
import { expect, test } from '@jest/globals';
import { readNativeEditorCard } from '../../../frontend/comfyui/ui/editor_actions/infrastructure/NativeEditorCardAdapter.js';
import { captureEditorInputs } from '../../../frontend/comfyui/ui/editor_actions/application/EditorField.js';
import { projectNativeWidgetEdits } from '../../../frontend/comfyui/ui/surface/NativeProjectedWidgetEdits.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

test('reads advanced state from its owner even when the footer has been removed', () => {
  const mount = document.createElement('div');
  mount.className = 'sugarcubes-native-node-card sugarcubes-cube-face__native-card-mount';
  const root = document.createElement('div');
  root.className = 'lg-node';
  const header = document.createElement('div');
  header.className = 'lg-node-header';
  const headerRow = document.createElement('div');
  const titleOwner = document.createElement('div'),
    title = document.createElement('div');
  title.dataset.testid = 'node-title';
  titleOwner.append(title);
  headerRow.append(titleOwner);
  header.append(headerRow);
  root.append(header);
  mount.append(root);
  document.body.append(mount);
  let shown = true;
  Object.assign(mount, {
    _vnode: {
      type: { __name: 'LGraphNode' },
      component: {
        props: {
          nodeData: {
            type: 'VAEEncodeTiled',
            flags: { collapsed: true },
            widgets: [],
            sugarcubesAdvancedInputs: {
              shown: () => shown,
              setShown: (value: boolean) => {
                shown = value;
              },
            },
          },
        },
        subTree: { el: root },
      },
    },
  });
  const card = readNativeEditorCard(root);
  expect(card?.header).toBe(header);
  expect(card?.advanced?.shown()).toBe(true);
  card?.advanced?.setShown(false);
  expect(shown).toBe(false);
  mount.remove();
});

test('adapts owned custom JSON widgets and spec-free advanced controls through their native callbacks', () => {
  const mount = document.createElement('div');
  mount.className = 'sugarcubes-native-node-card sugarcubes-cube-face__native-card-mount';
  const root = document.createElement('div');
  root.className = 'lg-node';
  mount.append(root);
  document.body.append(mount);
  let customApplied: unknown;
  const custom = {
    name: 'layers',
    type: 'layer_stack',
    value: { items: [1, 2, 3], mask: null },
    callback: (value: unknown) => {
      customApplied = value;
    },
  };
  const hidden = {
    name: 'tile_size',
    type: 'number',
    value: 512,
    options: { advanced: true, precision: 0 },
    callback: () => undefined,
  };
  const transient = { ...custom, name: 'preview', serialize: false };
  Object.assign(mount, {
    _vnode: {
      type: { __name: 'LGraphNode' },
      component: {
        props: {
          nodeData: {
            type: 'Layers',
            widgets: [],
            sugarcubesEditorWidgets: [custom, hidden, transient],
          },
        },
        subTree: { el: root },
      },
    },
  });
  const fields = readNativeEditorCard(root)?.fields ?? [];
  expect(fields.map((field) => field.name)).toEqual(['layers', 'tile_size']);
  expect(fields[0]?.kind).toBe('json');
  expect(fields[0]?.write({ items: [4], mask: null })).toBe(true);
  expect(customApplied).toEqual({ items: [4], mask: null });
  expect(fields[0]?.write(['12', 0])).toBe(false);
  expect(fields[1]?.read()).toBe(512);
  expect(fields[1]?.write(768)).toBe(true);
  expect(hidden.value).toBe(768);
  mount.remove();
});
test('adapts only known native fields of the requested node and writes through its Vue emitter', () => {
  const sourceNode = { id: 1, widgets: [{ name: 'width', value: 1024 }] };
  const graph = { _nodes: [{ id: 11, subgraph: { _nodes: [sourceNode] } }] };
  const mount = document.createElement('div');
  mount.className = 'sugarcubes-native-node-card sugarcubes-cube-face__native-card-mount';
  const root = document.createElement('div');
  root.className = 'lg-node';
  mount.append(root);
  document.body.append(mount);
  const row = document.createElement('div');
  const control = document.createElement('div');
  const label = document.createElement('label');
  label.textContent = 'Width';
  row.append(label);
  row.append(control);
  const widgets = document.createElement('div');
  widgets.append(row);
  root.append(widgets);
  let value = 1024;
  const props = {
    widget: {
      name: 'width',
      type: 'number',
      options: { min: 1, max: 4096, precision: 0, disabled: false },
    },
    modelValue: value,
  };
  const component = {
    type: { __name: 'WidgetInputNumber' },
    component: {
      props,
      emit: (_event: string, next: number) => {
        value = next;
        props.modelValue = next;
      },
      subTree: { el: control },
    },
  };
  Object.assign(mount, {
    _vnode: {
      type: { __name: 'LGraphNode' },
      component: {
        props: {
          nodeData: {
            type: 'EmptyLatentImage',
            title: 'Latent',
            widgets: [
              {
                name: 'width',
                type: 'number',
                value: 1024,
                sugarcubesNativeWidgetOwner: () => ({ node: sourceNode, name: 'width' }),
              },
            ],
          },
        },
        subTree: {
          el: root,
          children: [
            {
              type: { __name: 'NodeWidgets' },
              component: { subTree: { el: widgets, children: [component] } },
            },
          ],
        },
      },
    },
  });
  const card = readNativeEditorCard(root, () => graph);
  expect(card?.nodeType).toBe('EmptyLatentImage');
  expect(card?.fields[0]?.targets?.()).toEqual([{ nodeId: '11:1', inputName: 'width' }]);
  expect(card?.fields).toHaveLength(1);
  expect(card?.fields[0]?.element).toBe(row);
  expect(card?.fields[0]?.element.contains(label)).toBe(true);
  expect(card?.fields[0]?.write(576)).toBe(true);
  expect(value).toBe(576);
  expect(card?.fields[0]?.write(8192)).toBe(true);
  expect(value).toBe(4096);
  props.widget.options = { ...props.widget.options, min: 64, max: 2048 };
  expect(card?.fields[0]?.write(16)).toBe(true);
  expect(value).toBe(64);
  expect(card?.fields[0]?.write(2048.5)).toBe(false);
  expect(value).toBe(64);
  props.widget.options = { ...props.widget.options, disabled: true };
  expect(card?.fields[0]?.write(768)).toBe(false);
  expect(value).toBe(64);
  const nested = document.createElement('div');
  nested.className = 'lg-node';
  nested.append(control);
  root.append(nested);
  props.widget.options = { ...props.widget.options, disabled: false };
  expect(card?.fields[0]?.write(128)).toBe(false);
  expect(value).toBe(64);
  expect(readNativeEditorCard(root)?.fields).toEqual([]);
  mount.remove();
});

test('captures declared advanced inputs without rendering them and protects linked inputs', () => {
  const mount = document.createElement('div');
  mount.className = 'sugarcubes-native-node-card sugarcubes-cube-face__native-card-mount';
  const root = document.createElement('div');
  root.className = 'lg-node';
  mount.append(root);
  document.body.append(mount);
  let applied = 0;
  const advanced = {
    name: 'tile_size',
    type: 'number',
    value: 512,
    options: { min: 1, max: 4096 },
    spec: { type: 'INT' },
    callback: (value: number) => {
      applied = value;
    },
  };
  const linked = { ...advanced, name: 'overlap', slotMetadata: { linked: true } };
  Object.assign(mount, {
    _vnode: {
      type: { __name: 'LGraphNode' },
      component: {
        props: {
          nodeData: {
            type: 'VAEEncodeTiled',
            title: 'VAE Encode',
            widgets: [],
            sugarcubesEditorWidgets: [advanced, linked],
          },
        },
        subTree: { el: root },
      },
    },
  });
  const fields = readNativeEditorCard(root)?.fields ?? [];
  expect(fields.map((field) => field.name)).toEqual(['tile_size', 'overlap']);
  expect(fields[0]?.read()).toBe(512);
  expect(fields[0]?.write(1024)).toBe(true);
  expect(applied).toBe(1024);
  expect(fields[0]?.write(1024.5)).toBe(false);
  expect(fields[0]?.write(8192)).toBe(true);
  expect(applied).toBe(4096);
  advanced.options = { min: 64, max: 2048 };
  expect(fields[0]?.write(16)).toBe(true);
  expect(applied).toBe(64);
  expect(fields[1]?.disabled()).toBe(true);
  expect(fields[1]?.write(2048)).toBe(false);
  mount.remove();
});

test('reads an integer shown with the native colour picker as a number and leaves colour strings alone', () => {
  const mount = document.createElement('div');
  mount.className = 'sugarcubes-native-node-card sugarcubes-cube-face__native-card-mount';
  const root = document.createElement('div');
  root.className = 'lg-node';
  mount.append(root);
  document.body.append(mount);
  const widgets = document.createElement('div');
  root.append(widgets);
  const written: Record<string, unknown> = {};
  const picker = (name: string, options: Record<string, unknown>, modelValue: unknown) => {
    const row = document.createElement('div'),
      control = document.createElement('div');
    row.append(document.createElement('label'), control);
    widgets.append(row);
    return {
      type: { __name: 'WidgetColorPicker' },
      component: {
        props: { widget: { name, type: 'color', options }, modelValue },
        emit: (_event: string, next: unknown) => {
          written[name] = next;
        },
        subTree: { el: control },
      },
    };
  };
  const pickers = [
    picker('color', { format: 'int', min: 0, max: 0xffffff, precision: 0 }, 16711680),
    picker('tint', { format: 'hex' }, '#ff0000'),
  ];
  Object.assign(mount, {
    _vnode: {
      type: { __name: 'LGraphNode' },
      component: {
        props: {
          nodeData: {
            type: 'EmptyImage',
            widgets: [
              { name: 'color', type: 'color', value: 16711680 },
              { name: 'tint', type: 'color', value: '#ff0000' },
            ],
          },
        },
        subTree: {
          el: root,
          children: [
            {
              type: { __name: 'NodeWidgets' },
              component: { subTree: { el: widgets, children: pickers } },
            },
          ],
        },
      },
    },
  });
  const fields = readNativeEditorCard(root)?.fields ?? [];
  expect(fields.map((field) => [field.name, field.kind])).toEqual([['color', 'number']]);
  expect(fields[0]?.read()).toBe(16711680);
  expect(fields[0]?.write(255)).toBe(true);
  expect(written).toEqual({ color: 255 });
  expect(fields[0]?.write(0x1000000)).toBe(true);
  expect(written.color).toBe(0xffffff);
  mount.remove();
});

test('a field forwarded from another node is read from its own list under the name it stands in for', () => {
  const mount = document.createElement('div');
  mount.className = 'sugarcubes-native-node-card sugarcubes-cube-face__native-card-mount';
  const root = document.createElement('div');
  root.className = 'lg-node';
  mount.append(root);
  document.body.append(mount);
  const lists = document.createElement('div');
  lists.className = 'sugarcubes-forwarded-fields';
  const holder = document.createElement('div');
  holder.setAttribute('data-sc-forwarded-field', 'width');
  const control = document.createElement('div');
  holder.append(control);
  lists.append(holder);
  root.append(lists);
  let value = 512;
  const props = {
    widget: { name: 'input.width', type: 'number', options: { min: 1, max: 4096, precision: 0 } },
    modelValue: value,
  };
  Object.assign(lists, {
    _vnode: {
      type: { __name: 'WidgetInputNumber' },
      component: {
        props,
        emit: (_event: string, next: number) => {
          value = next;
          props.modelValue = next;
        },
        subTree: { el: control },
      },
    },
  });
  Object.assign(mount, {
    _vnode: {
      type: { __name: 'LGraphNode' },
      component: {
        props: {
          nodeData: {
            type: 'EmptyImage',
            widgets: [
              { name: 'batch_size', type: 'number', value: 1 },
              { name: 'width', type: 'number', value: 512 },
            ],
          },
        },
        subTree: { el: root },
      },
    },
  });
  const fields = readNativeEditorCard(root)?.fields ?? [];
  const width = fields.find((field) => field.name === 'width');
  expect(fields.some((field) => field.name === 'input.width')).toBe(false);
  expect(width?.kind).toBe('number');
  expect(width?.element).toBe(control);
  expect(width?.write(640)).toBe(true);
  expect(value).toBe(640);
  mount.remove();
});

/** Mount one card whose dropdown is drawn and whose declared fields come from a live node. */
function modelCard(declared: unknown) {
  const mount = document.createElement('div');
  mount.className = 'sugarcubes-native-node-card sugarcubes-cube-face__native-card-mount';
  const root = document.createElement('div');
  root.className = 'lg-node';
  const control = document.createElement('div');
  const input = document.createElement('input');
  control.append(input);
  root.append(control);
  mount.append(root);
  document.body.append(mount);
  const props = {
    widget: {
      name: 'diffusion_model',
      type: 'combo',
      options: { values: ['base.safetensors', 'turbo.safetensors'] },
    },
    modelValue: 'base.safetensors',
  };
  Object.assign(mount, {
    _vnode: {
      type: { __name: 'LGraphNode' },
      component: {
        props: {
          nodeData: { type: 'Models', widgets: [], sugarcubesEditorWidgets: declared },
        },
        subTree: {
          el: root,
          children: [
            {
              type: { __name: 'WidgetSelectDefault' },
              component: {
                props,
                emit: (_event: string, next: string) => {
                  props.modelValue = next;
                },
                subTree: { el: control },
              },
            },
          ],
        },
      },
    },
  });
  return { root, input, props, remove: () => mount.remove() };
}

test('a preset keeps and applies the choice of a dropdown whose text cannot be typed', () => {
  const card = modelCard([]);
  // The model picker is a combobox that only takes typing while it is open.
  card.input.readOnly = true;
  const [field] = readNativeEditorCard(card.root)?.fields ?? [];
  expect(captureEditorInputs(field ? [field] : [])).toEqual({
    diffusion_model: 'base.safetensors',
  });
  expect(field?.write('turbo.safetensors')).toBe(true);
  expect(card.props.modelValue).toBe('turbo.safetensors');
  card.input.disabled = true;
  expect(field?.write('base.safetensors')).toBe(false);
  card.remove();
});

test('a preset keeps a field that is not drawn when Comfy holds its value on the widget class', () => {
  // ComfyUI 0.29.0 widgets own their name and answer their value from the class.
  class Widget {
    readonly type = 'combo';
    readonly options = { values: ['auto', 'fp8'] };
    callback = (): void => undefined;
    #value = 'auto';
    constructor(readonly name: string) {}
    get value(): string {
      return this.#value;
    }
    set value(next: string) {
      this.#value = next;
    }
  }
  const vae = new Widget('vae');
  const node = { id: 7, widgets: [vae] } as unknown as ComfyNode;
  const card = modelCard(projectNativeWidgetEdits(node, [vae], () => true));
  const native = readNativeEditorCard(card.root);
  const field = native?.fields.find((candidate) => candidate.name === 'vae');
  expect(field?.read()).toBe('auto');
  vae.value = 'fp8';
  expect(field?.read()).toBe('fp8');
  expect(native?.modelInputs.find((input) => input.name === 'vae')?.read()).toBe('fp8');
  expect(field?.write('auto')).toBe(true);
  expect(vae.value).toBe('auto');
  card.remove();
});
